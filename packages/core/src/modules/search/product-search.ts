/**
 * Searching a store's products (P5-11, ADR-0034): each search carries a tenant token whose
 * filter names the store, so the engine itself refuses every other store's products. The
 * text is folded as the database folds it (P2-12), and a word's leading "ال" is dropped: the
 * engine splits it off every word it indexes, so "الحذاء" would otherwise need an "ال" in the
 * product's own words. When the engine is slow or down, or finds
 * nothing (a product just added may not be indexed yet), the answer is `null` and the
 * catalog searches the database instead.
 * @module search
 */
import { Meilisearch, type Key } from 'meilisearch';
import { generateTenantToken } from 'meilisearch/token';
import type { ProductSearch, ProductSearchScope } from '../catalog/index.ts';
import { readProductSearchKey, SEARCH_TIMEOUT_MS, type SearchEngine } from './engine.ts';
import { splitSearchWords } from './synonym-rules.ts';

/** The most products one search returns: more than anyone pages through. */
export const MAX_SEARCH_RESULTS = 1000;

/** How long a store's token lives: each search makes its own. */
const TOKEN_SECONDS = 60;

/** A store id as the database writes it; nothing else reaches a filter. */
const STORE_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

/** What the storefront may find: live products only (the database checks again). */
const STOREFRONT_FILTER = 'status = "active"';

/**
 * Makes a store's search token: signed with the index's search key, its filter fixed to the
 * store, so even a search that forgets the store sees nothing else.
 *
 * @param key - The index's search-only key.
 * @param index - The product index.
 * @param storeId - The store (a UUID).
 * @returns The token.
 * @throws Error for a store id that is not a UUID.
 */
export async function createStoreSearchToken(
  key: Pick<Key, 'key' | 'uid'>,
  index: string,
  storeId: string,
): Promise<string> {
  if (!STORE_ID.test(storeId)) throw new Error('search: malformed store id');
  return generateTenantToken({
    apiKey: key.key,
    apiKeyUid: key.uid,
    searchRules: { [index]: { filter: `storeId = "${storeId}"` } },
    expiresAt: new Date(Date.now() + TOKEN_SECONDS * 1000),
  });
}

/**
 * Creates the catalog's search engine: a store's products, most relevant first, through the
 * store's token; `null` when the engine cannot answer.
 *
 * @param engine - The engine.
 * @param log - Where a failed search is noted (the API's logger).
 * @returns The search the catalog reads with.
 * @see createStoreSearchToken - the token.
 * @see splitSearchWords - the text as the engine is asked.
 */
export function createProductSearch(
  engine: SearchEngine,
  log: (message: string) => void = () => undefined,
): ProductSearch {
  let key: Promise<Key> | null = null;
  return {
    async findProductIds(storeId: string, text: string, scope: ProductSearchScope) {
      try {
        key ??= readProductSearchKey(engine);
        const token = await createStoreSearchToken(await key, engine.config.productIndex, storeId);
        const client = new Meilisearch({
          host: engine.config.url,
          apiKey: token,
          timeout: SEARCH_TIMEOUT_MS,
        });
        const found = await client
          .index<{ id: string }>(engine.config.productIndex)
          .search(splitSearchWords(text).join(' '), {
            limit: MAX_SEARCH_RESULTS,
            attributesToRetrieve: ['id'],
            ...(scope === 'storefront' ? { filter: STOREFRONT_FILTER } : {}),
          });
        // Nothing found: the database tries too, for a product not indexed yet.
        return found.hits.length > 0 ? found.hits.map((hit) => hit.id) : null;
      } catch (error) {
        // A key that could not be read is read again next time.
        key = null;
        log(`search: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
    },
  };
}
