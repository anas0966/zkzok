/**
 * Variant facts other modules need (P2-07): names, option values and SKUs, read in the
 * caller's store transaction, so inventory shows its lines without reading catalog tables.
 * @module catalog
 */
import type { TenantTransaction } from '@zkzok/db';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { products, productVariants } from './schema.ts';

/** A variant as stock screens name it. */
export interface VariantSummary {
  readonly id: string;
  readonly productId: string;
  readonly productTitle: string;
  readonly optionValues: string[];
  readonly sku: string | null;
}

/** The columns a summary reads. */
const SUMMARY_COLUMNS = {
  id: productVariants.id,
  productId: productVariants.productId,
  productTitle: products.title,
  optionValues: productVariants.optionValues,
  sku: productVariants.sku,
};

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
