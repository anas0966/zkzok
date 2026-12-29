/**
 * What the catalog asks of a search engine, and what it gives one (P5-11, ADR-0034). The
 * catalog never imports the engine: it is handed a `ProductSearch`, and the search module
 * reads products through `listProductSearchDocuments`, never the catalog's tables.
 * @module catalog
 */
import type { TenantTransaction } from '@zkzok/db';
import { asc, inArray, sql, type SQL } from 'drizzle-orm';
import type { ProductStatus } from './rules.ts';
import { products, productTranslations, productVariants } from './schema.ts';

export type { ProductSearch, ProductSearchScope } from '../../product-search.ts';

/** A product as the search engine holds it: what people search by, and what narrows it. */
export interface ProductSearchDocument {
  readonly id: string;
  readonly storeId: string;
  readonly status: ProductStatus;
  readonly title: string;
  /** Its titles in its other languages. */
  readonly titles: readonly string[];
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly skus: readonly string[];
}

/**
 * Reads the search documents of a store's products; an id with no product (deleted) has none.
 *
 * @param tx - The store's transaction.
 * @param productIds - The products.
 * @returns Their documents.
 */
export async function listProductSearchDocuments(
  tx: TenantTransaction,
  productIds: readonly string[],
): Promise<ProductSearchDocument[]> {
  if (productIds.length === 0) return [];
  const ids = [...productIds];
  const [rows, translations, variants] = await Promise.all([
    tx
      .select({
        id: products.id,
        storeId: products.storeId,
        status: products.status,
        title: products.title,
        vendor: products.vendor,
        productType: products.productType,
        tags: products.tags,
      })
      .from(products)
      .where(inArray(products.id, ids)),
    tx
      .select({ productId: productTranslations.productId, title: productTranslations.title })
      .from(productTranslations)
      .where(inArray(productTranslations.productId, ids)),
    tx
      .select({ productId: productVariants.productId, sku: productVariants.sku })
      .from(productVariants)
      .where(inArray(productVariants.productId, ids))
      .orderBy(asc(productVariants.position)),
  ]);
  return rows.map((row) => ({
    ...row,
    tags: row.tags,
    titles: translations
      .filter((translation) => translation.productId === row.id && translation.title)
      .map((translation) => translation.title ?? ''),
    skus: variants
      .filter((variant) => variant.productId === row.id && variant.sku)
      .map((variant) => variant.sku ?? ''),
  }));
}

/**
 * Lists every product id of the store (a reindex of its search documents).
 *
 * @param tx - The store's transaction.
 * @returns The ids.
 */
export async function listStoreProductIds(tx: TenantTransaction): Promise<string[]> {
  const rows = await tx.select({ id: products.id }).from(products);
  return rows.map((row) => row.id);
}

/**
 * Builds a SQL array of product ids, for `any()` and `array_position()`.
 *
 * @param ids - The ids (UUIDs, from the search engine).
 * @returns The `uuid[]` expression.
 */
export function buildProductIdArray(ids: readonly string[]): SQL {
  return sql`array[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;
}

/**
 * Tells as SQL on `products` whether a product is among ids (none: no product).
 *
 * @param ids - The ids.
 * @returns The condition.
 */
export function matchProductIds(ids: readonly string[]): SQL {
  return ids.length === 0 ? sql`false` : sql`${products.id} = any(${buildProductIdArray(ids)})`;
}
