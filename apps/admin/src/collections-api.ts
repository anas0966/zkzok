/**
 * GraphQL operations of the collection screens (64, 65), typed from the API's schema
 * (ADR-0015).
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import {
  buildProductQueryKey,
  buildProductStoreQuery,
  EARLY_READ_FRESH_MS,
} from './catalog-reads.ts';
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { IMAGE_FIELDS } from './products-api.ts';

/** A product as a collection shows it. */
const COLLECTION_PRODUCT_FIELDS = parseGraphql(`
  fragment CollectionProductFields on CollectionProduct {
    id title status minPriceMinor cover { id alt url(width: 128) }
  }
`);

/** A product row of a collection. */
export type CollectionProductRecord = ResultOf<typeof COLLECTION_PRODUCT_FIELDS>;

/** What the list and the editor read of a collection. */
const COLLECTION_FIELDS = parseGraphql(
  `
  fragment CollectionFields on Collection {
    id title descriptionHtml handle kind match sortOrder published publishAt seoTitle
    seoDescription productCount createdAt updatedAt
    conditions { field operator value }
    image { ...ImageFields }
  }
`,
  [IMAGE_FIELDS],
);

/** A collection as the screens read it. */
export type CollectionRecord = ResultOf<typeof COLLECTION_FIELDS>;

const COLLECTION_LIST = parseGraphql(
  `query CollectionList($storeId: ID!) { collections(storeId: $storeId) { ...CollectionFields } }`,
  [COLLECTION_FIELDS],
);

const COLLECTION = parseGraphql(
  `query Collection($storeId: ID!, $id: ID!) {
    collection(storeId: $storeId, id: $id) {
      ...CollectionFields
      products { ...CollectionProductFields }
    }
  }`,
  [COLLECTION_FIELDS, COLLECTION_PRODUCT_FIELDS],
);

/** A collection with a manual collection's products, as the editor reads it. */
export type CollectionDetailsRecord = ResultOf<typeof COLLECTION>['collection'];

const COLLECTION_PREVIEW = parseGraphql(
  `query CollectionPreview($storeId: ID!, $rules: CollectionRulesInput!, $first: Int) {
    collectionPreview(storeId: $storeId, rules: $rules, first: $first) {
      total items { ...CollectionProductFields }
    }
  }`,
  [COLLECTION_PRODUCT_FIELDS],
);

/** The conditions and order a preview asks about. */
export type CollectionRules = VariablesOf<typeof COLLECTION_PREVIEW>['rules'];

/** What conditions select: how many, and the first few. */
export type CollectionPreviewRecord = ResultOf<typeof COLLECTION_PREVIEW>['collectionPreview'];

const CREATE_COLLECTION = parseGraphql(
  `mutation CreateCollection($storeId: ID!, $input: CollectionInput!) {
    createCollection(storeId: $storeId, input: $input) {
      ...CollectionFields
      products { ...CollectionProductFields }
    }
  }`,
  [COLLECTION_FIELDS, COLLECTION_PRODUCT_FIELDS],
);

/** What the editor saves. */
export type CollectionInput = VariablesOf<typeof CREATE_COLLECTION>['input'];

const UPDATE_COLLECTION = parseGraphql(
  `mutation UpdateCollection($storeId: ID!, $id: ID!, $input: CollectionInput!) {
    updateCollection(storeId: $storeId, id: $id, input: $input) {
      ...CollectionFields
      products { ...CollectionProductFields }
    }
  }`,
  [COLLECTION_FIELDS, COLLECTION_PRODUCT_FIELDS],
);

const DELETE_COLLECTIONS = parseGraphql(`
  mutation DeleteCollections($storeId: ID!, $ids: [ID!]!) { deleteCollections(storeId: $storeId, ids: $ids) }
`);

const SET_COLLECTIONS_PUBLISHED = parseGraphql(`
  mutation SetCollectionsPublished($storeId: ID!, $ids: [ID!]!, $published: Boolean!) {
    setCollectionsPublished(storeId: $storeId, ids: $ids, published: $published)
  }
`);

/**
 * Reads a store's collections (screen 64).
 *
 * @param storeId - The store.
 * @returns The collections, newest first.
 */
export async function fetchCollectionList(storeId: string): Promise<readonly CollectionRecord[]> {
  return (await requestGraphql(COLLECTION_LIST, { storeId })).collections;
}

/**
 * The collections list's query (screen 64), shared by the page and its early start.
 *
 * @param storeId - The store.
 * @returns The query's key, function and freshness.
 * @see fetchCollectionList - the request.
 */
export function buildCollectionListQuery(storeId: string): {
  readonly queryKey: unknown[];
  readonly queryFn: () => Promise<readonly CollectionRecord[]>;
  readonly staleTime: number;
} {
  return {
    queryKey: buildProductQueryKey(storeId, 'collections'),
    queryFn: () => fetchCollectionList(storeId),
    staleTime: EARLY_READ_FRESH_MS,
  };
}

/**
 * Starts the collections page's reads, the store and the list, when it is the first screen,
 * alongside its code instead of after it renders (P3-01).
 *
 * @param queryClient - The app's query client.
 * @param storeId - The store.
 * @returns Nothing; the page reads the results from the cache.
 * @see startProductsPageReads - the same for the products list.
 * @see buildCollectionListQuery - the list.
 */
export function startCollectionsPageReads(queryClient: QueryClient, storeId: string): void {
  // A failure is left to the page, which asks again and shows it.
  queryClient.query(buildProductStoreQuery(storeId)).catch(() => undefined);
  queryClient.query(buildCollectionListQuery(storeId)).catch(() => undefined);
}

/**
 * Reads one collection with a manual collection's products (screen 65).
 *
 * @param storeId - The store.
 * @param id - The collection.
 * @returns The collection.
 */
export async function fetchCollectionRecord(
  storeId: string,
  id: string,
): Promise<CollectionDetailsRecord> {
  return (await requestGraphql(COLLECTION, { storeId, id })).collection;
}

/**
 * Asks which products conditions select, before saving.
 *
 * @param storeId - The store.
 * @param rules - Match, conditions and order.
 * @param first - How many products to return.
 * @returns How many match, and the first ones.
 */
export async function fetchCollectionPreview(
  storeId: string,
  rules: CollectionRules,
  first: number,
): Promise<CollectionPreviewRecord> {
  return (await requestGraphql(COLLECTION_PREVIEW, { storeId, rules, first })).collectionPreview;
}

/**
 * Saves a collection: creates it without an id, else saves it.
 *
 * @param storeId - The store.
 * @param id - The collection, or `null` for a new one.
 * @param input - Its fields.
 * @returns The saved collection.
 */
export async function saveCollection(
  storeId: string,
  id: string | null,
  input: CollectionInput,
): Promise<CollectionDetailsRecord> {
  return id
    ? (await requestGraphql(UPDATE_COLLECTION, { storeId, id, input })).updateCollection
    : (await requestGraphql(CREATE_COLLECTION, { storeId, input })).createCollection;
}

/**
 * Deletes collections (not their products).
 *
 * @param storeId - The store.
 * @param ids - The collections.
 * @returns How many were deleted.
 */
export async function deleteStoreCollections(
  storeId: string,
  ids: readonly string[],
): Promise<number> {
  return (await requestGraphql(DELETE_COLLECTIONS, { storeId, ids: [...ids] })).deleteCollections;
}

/**
 * Shows or hides collections on the online store.
 *
 * @param storeId - The store.
 * @param ids - The collections.
 * @param published - Shown or hidden.
 * @returns How many changed.
 */
export async function updateCollectionsPublished(
  storeId: string,
  ids: readonly string[],
  published: boolean,
): Promise<number> {
  return (await requestGraphql(SET_COLLECTIONS_PUBLISHED, { storeId, ids: [...ids], published }))
    .setCollectionsPublished;
}
