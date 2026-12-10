/**
 * Access and reading shared by the catalog services (P2-02): the module's error, its row
 * types, the `products` access check, and reading a whole product in the store's context.
 * @module catalog
 */
import type { DatabaseClient, TenantTransaction } from '@zkzok/db';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { ServiceError, isUniqueViolation } from '../../errors.ts';
import { hasAccess, resolveStoreAccess, type RequiredAccess } from '../permissions/index.ts';
import { findUserStore, type Store } from '../stores/index.ts';
import {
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
}

/** The store a catalog request runs in, after its access check. */
export interface CatalogScope {
  readonly context: { userId: string; accountId: string; storeId: string };
  readonly store: Store;
}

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
  const access = z.uuid().safeParse(storeId).success
    ? await resolveStoreAccess(client, userId, storeId)
    : null;
  const store = access ? await findUserStore(client, userId, storeId) : null;
  if (!access || !store) throw new CatalogError('NOT_FOUND');
  if (!hasAccess(access.permissions.products, required)) throw new CatalogError('FORBIDDEN');
  if (required !== 'view' && store.archivedAt) throw new CatalogError('ARCHIVED');
  return { context: { userId, accountId: access.accountId, storeId }, store };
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
    if (isUniqueViolation(error, 'products_store_handle_unique')) {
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
  const [options, variants, translations, marketPrices] = await Promise.all([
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
  ]);
  return { product, options, variants, translations, marketPrices };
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
