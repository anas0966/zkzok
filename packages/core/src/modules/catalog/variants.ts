/**
 * Variant facts other modules need (P2-07, P2-08): names, option values, SKUs and stock
 * settings, read in the caller's store transaction, so inventory shows its lines without
 * reading catalog tables.
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, eq, ilike, inArray, isNotNull, or, type SQL } from 'drizzle-orm';
import { requireCatalogAccess } from './access.ts';
import { buildCollectionMembershipFilter } from './collections.ts';
import { VARIANT_PRICES_INPUT, parseCatalogInput, type VariantPricesInput } from './inputs.ts';
import { products, productVariants } from './schema.ts';
import { escapeLikePattern } from './service.ts';

/** A variant as stock screens name it. */
export interface VariantSummary {
  readonly id: string;
  readonly productId: string;
  readonly productTitle: string;
  readonly optionValues: string[];
  readonly sku: string | null;
  /** Whether stock is counted for it. */
  readonly trackQuantity: boolean;
  /** Stock at or below this (and above zero) is low. */
  readonly lowStockThreshold: number;
}

/** The columns a summary reads. */
const SUMMARY_COLUMNS = {
  id: productVariants.id,
  productId: productVariants.productId,
  productTitle: products.title,
  optionValues: productVariants.optionValues,
  sku: productVariants.sku,
  trackQuantity: productVariants.trackQuantity,
  lowStockThreshold: productVariants.lowStockThreshold,
};

/** How many variants {@link listStoreVariants} reads at most. */
const STORE_VARIANT_LIMIT = 20_000;

/**
 * Reads variants of the store in the transaction's context, by id.
 *
 * @param tx - A transaction in the store's context.
 * @param variantIds - The variants (others' are not seen).
 * @returns Their summaries, by product title then position.
 * @see findVariantsBySku - the same store's variants by SKU.
 */
export async function listVariantSummaries(
  tx: TenantTransaction,
  variantIds: readonly string[],
): Promise<VariantSummary[]> {
  if (variantIds.length === 0) return [];
  return tx
    .select(SUMMARY_COLUMNS)
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(inArray(productVariants.id, [...variantIds]))
    .orderBy(asc(products.title), asc(productVariants.position));
}

/**
 * Finds the store's variants with the given SKUs (to match stock moved between stores).
 *
 * @param tx - A transaction in the store's context.
 * @param skus - The SKUs.
 * @returns The variant id of each SKU found.
 */
export async function findVariantsBySku(
  tx: TenantTransaction,
  skus: readonly string[],
): Promise<Map<string, string>> {
  if (skus.length === 0) return new Map();
  const rows = await tx
    .select({ id: productVariants.id, sku: productVariants.sku })
    .from(productVariants)
    .where(and(isNotNull(productVariants.sku), inArray(productVariants.sku, [...skus])));
  return new Map(rows.flatMap((row) => (row.sku ? [[row.sku, row.id] as const] : [])));
}

/** Which of the store's variants {@link listStoreVariants} reads. */
export interface StoreVariantFilter {
  /** Only these products' variants. */
  readonly productIds?: readonly string[];
  /** Part of a product title or SKU (case ignored). */
  readonly search?: string;
  /** Only products in this collection. */
  readonly collectionId?: string;
  /** Only variants whose stock is counted. */
  readonly trackedOnly?: boolean;
}

/**
 * Lists the store's variants that match a filter, for stock screens (P2-08): the inventory
 * list and the products' stock column.
 *
 * @param tx - A transaction in the store's context.
 * @param filter - Products, a search, a collection, and whether only tracked ones.
 * @returns Their summaries, by product title then position (at most 20,000).
 * @see listVariantSummaries - the same by variant id.
 * @see buildCollectionMembershipFilter - the collection filter.
 */
export async function listStoreVariants(
  tx: TenantTransaction,
  filter: StoreVariantFilter,
): Promise<VariantSummary[]> {
  const search = filter.search?.trim();
  const pattern = search ? `%${escapeLikePattern(search)}%` : null;
  const conditions: (SQL | undefined)[] = [
    filter.productIds ? inArray(productVariants.productId, [...filter.productIds]) : undefined,
    pattern ? or(ilike(products.title, pattern), ilike(productVariants.sku, pattern)) : undefined,
    filter.collectionId
      ? await buildCollectionMembershipFilter(tx, filter.collectionId)
      : undefined,
    filter.trackedOnly ? eq(productVariants.trackQuantity, true) : undefined,
  ];
  if (filter.productIds?.length === 0) return [];
  return tx
    .select(SUMMARY_COLUMNS)
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(and(...conditions))
    .orderBy(asc(products.title), asc(productVariants.productId), asc(productVariants.position))
    .limit(STORE_VARIANT_LIMIT);
}

/**
 * Sets existing variants' price, compare-at price and cost (imports updating by SKU, P2-10).
 * A compare-at price not above the price is dropped, as the editor would refuse it.
 *
 * @param client - The database client.
 * @param userId - Who changes them (needs products: edit).
 * @param storeId - The store.
 * @param updates - The variants and their amounts (up to 100); others' ids are ignored.
 * @returns How many variants changed.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function updateVariantPrices(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  updates: VariantPricesInput,
): Promise<number> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(VARIANT_PRICES_INPUT, updates);
  return runInTenantContext(client, scope.context, async (tx) => {
    let changed = 0;
    for (const update of parsed) {
      const compareAt =
        update.compareAtPriceMinor !== null && update.compareAtPriceMinor > update.priceMinor
          ? update.compareAtPriceMinor
          : null;
      const rows = await tx
        .update(productVariants)
        .set({
          priceMinor: update.priceMinor,
          compareAtPriceMinor: compareAt,
          ...(update.costMinor === null ? {} : { costMinor: update.costMinor }),
          updatedAt: new Date(),
        })
        .where(eq(productVariants.id, update.variantId))
        .returning({ id: productVariants.id });
      changed += rows.length;
    }
    return changed;
  });
}
