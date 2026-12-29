/**
 * Public entry of the search module (P5-11, ADR-0034): the engine and its index, each store's
 * search through its tenant token, and the indexer the worker runs.
 * @module search
 */
export { searchChanges, storeSearchSynonyms } from './schema.ts';
export { registerSearchGraphql } from './graphql.ts';
export {
  createSearchSynonyms,
  deleteSearchSynonyms,
  listSearchSynonyms,
  updateSearchSynonyms,
  type SearchSynonymGroup,
} from './synonyms.ts';
export {
  listMatchingSynonyms,
  splitSearchWords,
  parseSynonymWords,
  SearchSynonymError,
  SYNONYM_LIMITS,
  type SearchSynonymErrorCode,
} from './synonym-rules.ts';
export {
  createSearchEngine,
  ensureProductIndex,
  PRODUCT_INDEX_SETTINGS,
  readProductSearchKey,
  readSearchConfig,
  SEARCH_TIMEOUT_MS,
  type SearchConfig,
  type SearchEngine,
} from './engine.ts';
export {
  createProductSearch,
  createStoreSearchToken,
  MAX_SEARCH_RESULTS,
} from './product-search.ts';
export {
  syncSearchChanges,
  recordStoreSearchChanges,
  requestStoreReindex,
  SEARCH_CHANGE_CHANNEL,
  startProductIndexer,
  type ProductIndexer,
} from './indexer.ts';
