/**
 * Access and reading shared by the catalog services (P2-02): the module's error, its row
 * types, the `products` access check, and reading a whole product in the store's context.
 * @module catalog
 */
import type { DatabaseClient, TenantTransaction } from '@zkzok/db';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ServiceError, isUniqueViolation } from '../../errors.ts';
import { listReadyMedia, type MediaAsset } from '../media/index.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import {
  productMedia,
  productOptions,
  productTranslations,
  products,
  productVariants,
  variantMarketPrices,
} from './schema.ts';

/** Why a catalog request was refused; GraphQL passes `code` and `field` to the admin. */
export type CatalogErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'SKU_TAKEN' | 'HANDLE_TAKEN';

/** A refused catalog request. */
export class CatalogError extends ServiceError<CatalogErrorCode> {}

export type Product = typeof products.$inferSelect;
export type ProductOption = typeof productOptions.$inferSelect;
export type ProductVariant = typeof productVariants.$inferSelect;
export type ProductTranslation = typeof productTranslations.$inferSelect;
export type VariantMarketPrice = typeof variantMarketPrices.$inferSelect;

/** A product with everything the editor shows (screen 18). */
export interface ProductDetails {
  readonly product: Product;
  readonly options: ProductOption[];
  readonly variants: ProductVariant[];
  readonly translations: ProductTranslation[];
  readonly marketPrices: VariantMarketPrice[];
  /** Its images in order (P2-03). */
  readonly media: ProductImage[];
}

/** One of a product's images: the stored image and its place. */
export type ProductImage = MediaAsset & { readonly position: number };

/** The store a catalog request runs in, after its access check. */
export type CatalogScope = StoreAreaScope;

/**
 * Checks the person's `products` access in a store and reads the store's settings.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @returns The tenant context and the store.
 * @throws CatalogError `NOT_FOUND` (not their store), `FORBIDDEN`, `ARCHIVED` (writes to an archived store).
 */
export async function requireCatalogAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<CatalogScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'products', required);
  if (typeof scope === 'string') throw new CatalogError(scope);
  return scope;
}

/**
 * Runs a catalog write, turning a duplicate SKU or handle that slipped past the checks (two
 * saves at once) into its error.
 *
 * @param work - The write.
 * @returns What it returns.
 * @throws CatalogError `SKU_TAKEN` or `HANDLE_TAKEN`, or whatever the work throws.
 */
export async function runCatalogWrite<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isUniqueViolation(error, 'product_variants_store_sku_unique')) {
      throw new CatalogError('SKU_TAKEN');
    }
    if (
      isUniqueViolation(error, 'products_store_handle_unique') ||
      isUniqueViolation(error, 'collections_store_handle_unique')
    ) {
      throw new CatalogError('HANDLE_TAKEN', 'handle');
    }
    throw error;
  }
}

/**
 * Reads a product with its options, variants, translations and market prices.
 *
 * @param tx - The store's transaction.
 * @param productId - The product.
 * @returns The details, or `null` when the store has no such product.
 */
async function readProductDetails(
  tx: TenantTransaction,
  productId: string,
): Promise<ProductDetails | null> {
  const [product] = await tx.select().from(products).where(eq(products.id, productId));
  if (!product) return null;
  const [options, variants, translations, marketPrices, placed] = await Promise.all([
    tx
      .select()
      .from(productOptions)
      .where(eq(productOptions.productId, productId))
      .orderBy(asc(productOptions.position)),
    tx
      .select()
      .from(productVariants)
      .where(eq(productVariants.productId, productId))
      .orderBy(asc(productVariants.position)),
    tx
      .select()
      .from(productTranslations)
      .where(eq(productTranslations.productId, productId))
      .orderBy(asc(productTranslations.locale)),
    tx
      .select()
      .from(variantMarketPrices)
      .where(eq(variantMarketPrices.productId, productId))
      .orderBy(asc(variantMarketPrices.variantId), asc(variantMarketPrices.market)),
    tx
      .select({ mediaId: productMedia.mediaId, position: productMedia.position })
      .from(productMedia)
      .where(eq(productMedia.productId, productId))
      .orderBy(asc(productMedia.position)),
  ]);
  const assets = new Map(
    (
      await listReadyMedia(
        tx,
        placed.map((row) => row.mediaId),
      )
    ).map((asset) => [asset.id, asset]),
  );
  const media = placed.flatMap(({ mediaId, position }) => {
    const asset = assets.get(mediaId);
    return asset ? [{ ...asset, position }] : [];
  });
  return { product, options, variants, translations, marketPrices, media };
}

/**
 * Reads a product or refuses.
 *
 * @param tx - The store's transaction.
 * @param productId - The product.
 * @returns The details.
 * @throws CatalogError `NOT_FOUND`.
 */
export async function requireProductDetails(
  tx: TenantTransaction,
  productId: string,
): Promise<ProductDetails> {
  const details = z.uuid().safeParse(productId).success
    ? await readProductDetails(tx, productId)
    : null;
  if (!details) throw new CatalogError('NOT_FOUND');
  return details;
}
