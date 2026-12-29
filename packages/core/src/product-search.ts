/**
 * What the catalog asks of a search engine (P5-11, ADR-0034), with no import of its own: the
 * GraphQL context, the catalog and the search module all name it without a cycle.
 * @module catalog
 */

/** Which products a search may find: the storefront's live ones, or all the admin lists. */
export type ProductSearchScope = 'storefront' | 'admin';

/** A search engine, handed to the catalog's reads (the database stays the fallback). */
export interface ProductSearch {
  /**
   * Finds a store's products matching what a person typed, most relevant first.
   *
   * @param storeId - The store; the engine searches nothing else.
   * @param text - What the person typed.
   * @param scope - The storefront (active products) or the admin (all).
   * @returns The product ids, or `null` when the engine cannot answer or finds nothing (then
   *   the database searches).
   */
  findProductIds(
    storeId: string,
    text: string,
    scope: ProductSearchScope,
  ): Promise<readonly string[] | null>;
}
