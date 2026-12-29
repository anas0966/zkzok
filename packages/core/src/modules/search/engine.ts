/**
 * The search engine (P5-11, ADR-0034): Meilisearch, read from the environment; the product
 * index and its settings; and the search-only key every store's token is signed with. The
 * master key stays in the API and the worker; nothing it signs leaves the server.
 * @module search
 */
import { Meilisearch, type Key, type Settings } from 'meilisearch';
import { z } from 'zod';

/** The environment's search settings: none without `MEILI_URL`, so search stays in the database. */
const SEARCH_ENV = z.object({
  MEILI_URL: z.url().optional(),
  MEILI_MASTER_KEY: z.string().min(16).optional(),
  /** The product index's name (`products`; tests use their own). */
  MEILI_PRODUCT_INDEX: z
    .string()
    .regex(/^[\w-]{1,100}$/u)
    .default('products'),
});

/** Where the engine is and how to reach it. */
export interface SearchConfig {
  readonly url: string;
  readonly masterKey: string;
  readonly productIndex: string;
}

/** A configured engine: its client (master key) and the product index's name. */
export interface SearchEngine {
  readonly config: SearchConfig;
  readonly client: Meilisearch;
}

/** How long a search may take before the database answers instead. */
export const SEARCH_TIMEOUT_MS = 1500;

/** The product index's settings: what is searched, what narrows it, and its languages. */
export const PRODUCT_INDEX_SETTINGS: Settings = {
  searchableAttributes: ['title', 'titles', 'synonyms', 'skus', 'vendor', 'productType', 'tags'],
  filterableAttributes: ['storeId', 'status'],
  displayedAttributes: ['id'],
  localizedAttributes: [
    {
      attributePatterns: ['title', 'titles', 'synonyms', 'vendor', 'productType', 'tags'],
      locales: ['ara', 'eng'],
    },
  ],
};

/**
 * Reads the engine's settings from the environment.
 *
 * @param environment - The process environment.
 * @returns The settings, or `null` when no engine is set (search stays in the database).
 * @throws ZodError when a value is malformed, or the URL comes without the key.
 */
export function readSearchConfig(
  environment: Readonly<Record<string, string | undefined>>,
): SearchConfig | null {
  const parsed = SEARCH_ENV.parse(environment);
  if (!parsed.MEILI_URL) return null;
  if (!parsed.MEILI_MASTER_KEY) throw new Error('MEILI_MASTER_KEY is required with MEILI_URL');
  return {
    url: parsed.MEILI_URL,
    masterKey: parsed.MEILI_MASTER_KEY,
    productIndex: parsed.MEILI_PRODUCT_INDEX,
  };
}

/**
 * Creates the engine's client (the master key: indexing and keys only).
 *
 * @param config - The engine's settings.
 * @returns The engine.
 */
export function createSearchEngine(config: SearchConfig): SearchEngine {
  return {
    config,
    client: new Meilisearch({
      host: config.url,
      apiKey: config.masterKey,
      timeout: SEARCH_TIMEOUT_MS * 4,
    }),
  };
}

/**
 * Makes sure the product index exists with its settings (the worker, on start; tests too).
 *
 * @param engine - The engine.
 * @returns Nothing, once the settings are applied.
 * @throws Error when the engine refuses.
 */
export async function ensureProductIndex(engine: SearchEngine): Promise<void> {
  const index = engine.config.productIndex;
  const created = await engine.client.createIndex(index, { primaryKey: 'id' }).waitTask();
  // An index that is already there is no error.
  if (created.status === 'failed' && created.error?.code !== 'index_already_exists') {
    throw new Error(`search index: ${created.error?.code ?? 'failed'}`);
  }
  const settled = await engine.client
    .index(index)
    .updateSettings(PRODUCT_INDEX_SETTINGS)
    .waitTask();
  if (settled.status === 'failed') {
    throw new Error(`search settings: ${settled.error?.code ?? 'failed'}`);
  }
}

/**
 * Names the search-only key of an index: one per index, so tests and environments never share.
 *
 * @param index - The index.
 * @returns The key's name.
 */
function buildSearchKeyName(index: string): string {
  return `zkzok-search-${index}`;
}

/**
 * Finds the index's search-only key, or creates it: every store's token is signed with it.
 *
 * @param engine - The engine.
 * @returns The key (its value and uid).
 * @throws Error when the engine cannot be reached.
 */
export async function readProductSearchKey(engine: SearchEngine): Promise<Key> {
  const name = buildSearchKeyName(engine.config.productIndex);
  const { results } = await engine.client.getKeys({ limit: 1000 });
  const found = results.find((key) => key.name === name);
  if (found) return found;
  return engine.client.createKey({
    name,
    description: 'Searches the product index through each store’s tenant token (ADR-0034).',
    actions: ['search'],
    indexes: [engine.config.productIndex],
    expiresAt: null,
  });
}
