/**
 * The catalog's items that other modules link to by id (P3-06c, navigation menus): a
 * collection's or product's address and title. It reads in whatever context the transaction
 * is: the store's own sees every item (the admin names them), the public one only what is
 * on sale or visible (row-level security), so a menu drops links shoppers may not follow.
 * @module catalog
 */
import type { TenantTransaction } from '@zkzok/db';
import { inArray } from 'drizzle-orm';
import { collections, products } from './schema.ts';

/** An item a link points at. */
export interface LinkTarget {
  readonly handle: string;
  readonly title: string;
}

/** The items found, by id; an id missing here is not there (or not seen in this context). */
export interface LinkTargets {
  readonly collections: ReadonlyMap<string, LinkTarget>;
  readonly products: ReadonlyMap<string, LinkTarget>;
}

/**
 * Reads the collections and products some links point at.
 *
 * @param tx - The store's transaction, or a public store transaction.
 * @param ids - The collections' and products' ids.
 * @param ids.collectionIds - The collections.
 * @param ids.productIds - The products.
 * @returns Their addresses and titles, by id.
 */
export async function listLinkTargets(
  tx: TenantTransaction,
  ids: { readonly collectionIds: readonly string[]; readonly productIds: readonly string[] },
): Promise<LinkTargets> {
  const selectTargetColumns = (table: typeof collections | typeof products) => ({
    id: table.id,
    handle: table.handle,
    title: table.title,
  });
  const [collectionRows, productRows] = await Promise.all([
    ids.collectionIds.length > 0
      ? tx
          .select(selectTargetColumns(collections))
          .from(collections)
          .where(inArray(collections.id, [...ids.collectionIds]))
      : [],
    ids.productIds.length > 0
      ? tx
          .select(selectTargetColumns(products))
          .from(products)
          .where(inArray(products.id, [...ids.productIds]))
      : [],
  ]);
  const buildTargetMap = (rows: readonly { id: string; handle: string; title: string }[]) =>
    new Map(rows.map((row) => [row.id, { handle: row.handle, title: row.title }]));
  return { collections: buildTargetMap(collectionRows), products: buildTargetMap(productRows) };
}
