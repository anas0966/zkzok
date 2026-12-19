/**
 * GraphQL operations of the content pages screens (94 and the page editor; P3-06b), typed
 * from the API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { buildOnlineStoreQueryKey } from './online-store-api.ts';

const PAGE_FIELDS = parseGraphql(`
  fragment ContentPageFields on ContentPage {
    id handle template title bodyHtml seoTitle seoDescription published publishAt visible
    createdAt updatedAt
  }
`);

/** A content page as the screens read it (texts by language). */
export type ContentPageRecord = ResultOf<typeof PAGE_FIELDS>;

const CONTENT_PAGES = parseGraphql(
  `query ContentPages($storeId: ID!) { contentPages(storeId: $storeId) { ...ContentPageFields } }`,
  [PAGE_FIELDS],
);

const CONTENT_PAGE = parseGraphql(
  `query ContentPage($storeId: ID!, $id: ID!) {
    contentPage(storeId: $storeId, id: $id) { ...ContentPageFields }
  }`,
  [PAGE_FIELDS],
);

const CREATE_CONTENT_PAGE = parseGraphql(
  `mutation CreateContentPage($storeId: ID!, $input: ContentPageInput!) {
    createContentPage(storeId: $storeId, input: $input) { ...ContentPageFields }
  }`,
  [PAGE_FIELDS],
);

const UPDATE_CONTENT_PAGE = parseGraphql(
  `mutation UpdateContentPage($storeId: ID!, $id: ID!, $input: ContentPageInput!) {
    updateContentPage(storeId: $storeId, id: $id, input: $input) { ...ContentPageFields }
  }`,
  [PAGE_FIELDS],
);

const SET_CONTENT_PAGES_PUBLISHED = parseGraphql(`
  mutation SetContentPagesPublished($storeId: ID!, $ids: [ID!]!, $published: Boolean!) {
    setContentPagesPublished(storeId: $storeId, ids: $ids, published: $published)
  }
`);

const DELETE_CONTENT_PAGES = parseGraphql(`
  mutation DeleteContentPages($storeId: ID!, $ids: [ID!]!) {
    deleteContentPages(storeId: $storeId, ids: $ids)
  }
`);

/** What saving a page sends. */
export type ContentPageInput = VariablesOf<typeof CREATE_CONTENT_PAGE>['input'];

/**
 * The query key of the store's pages, or of one page.
 *
 * @param storeId - The store.
 * @param pageId - One page, if any.
 * @returns The key.
 * @see buildOnlineStoreQueryKey - the online store's keys.
 */
export function buildContentPageQueryKey(storeId: string, pageId?: string): unknown[] {
  return buildOnlineStoreQueryKey(storeId, 'pages', ...(pageId ? [pageId] : []));
}

/**
 * Reads the store's pages, newest change first (94).
 *
 * @param storeId - The store.
 * @returns The pages.
 */
export async function requestContentPages(storeId: string): Promise<readonly ContentPageRecord[]> {
  return (await requestGraphql(CONTENT_PAGES, { storeId })).contentPages;
}

/**
 * Reads one page for the editor.
 *
 * @param storeId - The store.
 * @param pageId - The page.
 * @returns The page.
 * @throws GraphqlRequestError `NOT_FOUND` when the store has no such page.
 */
export async function requestContentPage(
  storeId: string,
  pageId: string,
): Promise<ContentPageRecord> {
  return (await requestGraphql(CONTENT_PAGE, { storeId, id: pageId })).contentPage;
}

/**
 * Creates a page, or saves an existing one.
 *
 * @param storeId - The store.
 * @param pageId - The page, or null for a new one.
 * @param input - Its texts by language, address, visibility and listing.
 * @returns The saved page.
 * @throws GraphqlRequestError naming the field the API refused, or `HANDLE_TAKEN`.
 */
export async function saveContentPage(
  storeId: string,
  pageId: string | null,
  input: ContentPageInput,
): Promise<ContentPageRecord> {
  return pageId
    ? (await requestGraphql(UPDATE_CONTENT_PAGE, { storeId, id: pageId, input })).updateContentPage
    : (await requestGraphql(CREATE_CONTENT_PAGE, { storeId, input })).createContentPage;
}

/**
 * Shows or hides pages in one go.
 *
 * @param storeId - The store.
 * @param ids - The pages.
 * @param published - Shown or hidden.
 * @returns How many changed.
 */
export async function updateContentPagesPublished(
  storeId: string,
  ids: readonly string[],
  published: boolean,
): Promise<number> {
  return (await requestGraphql(SET_CONTENT_PAGES_PUBLISHED, { storeId, ids: [...ids], published }))
    .setContentPagesPublished;
}

/**
 * Deletes pages.
 *
 * @param storeId - The store.
 * @param ids - The pages.
 * @returns How many were deleted.
 */
export async function deleteStoreContentPages(
  storeId: string,
  ids: readonly string[],
): Promise<number> {
  return (await requestGraphql(DELETE_CONTENT_PAGES, { storeId, ids: [...ids] }))
    .deleteContentPages;
}
