/**
 * GraphQL operations of the search synonyms screen (Figma 97b, P5-11), typed from the API's
 * schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';
import { buildOnlineStoreQueryKey } from './online-store-api.ts';

const SYNONYM_FIELDS = parseGraphql(`
  fragment SearchSynonymFields on SearchSynonymGroup { id words updatedAt }
`);

/** A group of words that find each other, as the list shows it. */
export type SearchSynonymRecord = ResultOf<typeof SYNONYM_FIELDS>;

const SEARCH_SYNONYMS = parseGraphql(
  `query SearchSynonyms($storeId: ID!) {
    searchSynonyms(storeId: $storeId) { ...SearchSynonymFields }
  }`,
  [SYNONYM_FIELDS],
);

const CREATE_SEARCH_SYNONYMS = parseGraphql(
  `mutation CreateSearchSynonyms($storeId: ID!, $words: [String!]!) {
    createSearchSynonyms(storeId: $storeId, words: $words) { ...SearchSynonymFields }
  }`,
  [SYNONYM_FIELDS],
);

const UPDATE_SEARCH_SYNONYMS = parseGraphql(
  `mutation UpdateSearchSynonyms($storeId: ID!, $id: ID!, $words: [String!]!) {
    updateSearchSynonyms(storeId: $storeId, id: $id, words: $words) { ...SearchSynonymFields }
  }`,
  [SYNONYM_FIELDS],
);

const DELETE_SEARCH_SYNONYMS = parseGraphql(`
  mutation DeleteSearchSynonyms($storeId: ID!, $ids: [ID!]!) {
    deleteSearchSynonyms(storeId: $storeId, ids: $ids)
  }
`);

/**
 * The query key of the store's synonyms.
 *
 * @param storeId - The store.
 * @returns The key.
 * @see buildOnlineStoreQueryKey - the online store's keys.
 */
export function buildSynonymQueryKey(storeId: string): unknown[] {
  return buildOnlineStoreQueryKey(storeId, 'synonyms');
}

/**
 * Reads the store's synonym groups, last edited first (97b).
 *
 * @param storeId - The store.
 * @returns The groups.
 */
export async function requestSearchSynonyms(storeId: string): Promise<SearchSynonymRecord[]> {
  return (await requestGraphql(SEARCH_SYNONYMS, { storeId })).searchSynonyms;
}

/**
 * Adds a group of words, or saves an existing one.
 *
 * @param storeId - The store.
 * @param groupId - The group, or null for a new one.
 * @param words - Its words.
 * @returns The saved group.
 * @throws GraphqlRequestError `VALIDATION` (`words`) or `LIMIT_REACHED`.
 */
export async function saveSearchSynonyms(
  storeId: string,
  groupId: string | null,
  words: readonly string[],
): Promise<SearchSynonymRecord> {
  return groupId
    ? (await requestGraphql(UPDATE_SEARCH_SYNONYMS, { storeId, id: groupId, words: [...words] }))
        .updateSearchSynonyms
    : (await requestGraphql(CREATE_SEARCH_SYNONYMS, { storeId, words: [...words] }))
        .createSearchSynonyms;
}

/**
 * Deletes groups.
 *
 * @param storeId - The store.
 * @param ids - The groups.
 * @returns How many were deleted.
 */
export async function deleteStoreSearchSynonyms(
  storeId: string,
  ids: readonly string[],
): Promise<number> {
  return (await requestGraphql(DELETE_SEARCH_SYNONYMS, { storeId, ids: [...ids] }))
    .deleteSearchSynonyms;
}
