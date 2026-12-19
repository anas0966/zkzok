/**
 * GraphQL operations of the redirects (Figma 97) and preferences (98) screens (P3-06d), typed
 * from the API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { buildOnlineStoreQueryKey } from './online-store-api.ts';

const REDIRECT_FIELDS = parseGraphql(`
  fragment RedirectFields on Redirect { id fromPath toPath source visits createdAt }
`);

/** A redirect as the list shows it. */
export type RedirectRecord = ResultOf<typeof REDIRECT_FIELDS>;

const REDIRECTS = parseGraphql(
  `query Redirects($storeId: ID!, $search: String, $page: Int) {
    redirects(storeId: $storeId, search: $search, page: $page) {
      items { ...RedirectFields } total page pageSize
    }
  }`,
  [REDIRECT_FIELDS],
);

/** One page of redirects, with how many there are in all. */
export type RedirectPageRecord = ResultOf<typeof REDIRECTS>['redirects'];

const CREATE_REDIRECT = parseGraphql(
  `mutation CreateRedirect($storeId: ID!, $input: RedirectInput!) {
    createRedirect(storeId: $storeId, input: $input) { ...RedirectFields }
  }`,
  [REDIRECT_FIELDS],
);

const UPDATE_REDIRECT = parseGraphql(
  `mutation UpdateRedirect($storeId: ID!, $id: ID!, $input: RedirectInput!) {
    updateRedirect(storeId: $storeId, id: $id, input: $input) { ...RedirectFields }
  }`,
  [REDIRECT_FIELDS],
);

const DELETE_REDIRECTS = parseGraphql(`
  mutation DeleteRedirects($storeId: ID!, $ids: [ID!]!) {
    deleteRedirects(storeId: $storeId, ids: $ids)
  }
`);

const IMPORT_REDIRECTS = parseGraphql(`
  mutation ImportRedirects($storeId: ID!, $rows: [RedirectInput!]!) {
    importRedirects(storeId: $storeId, rows: $rows) { created updated refused { line field } }
  }
`);

/** What an import did: rows added, rows updated, and the lines refused with their field. */
export type RedirectImportReport = ResultOf<typeof IMPORT_REDIRECTS>['importRedirects'];

/** A redirect as it is sent: the old path and its target. */
export type RedirectInput = VariablesOf<typeof CREATE_REDIRECT>['input'];

const PREFERENCE_FIELDS = parseGraphql(`
  fragment StorePreferenceFields on StorePreferences {
    homeTitle homeDescription passwordEnabled passwordSet passwordMessage autoRedirect
    shareImage { id fileName width height ready url(width: 512) }
    trackers { provider trackerId enabled }
  }
`);

/** The store's preferences as the screen reads them (texts by language). */
export type StorePreferencesRecord = ResultOf<typeof PREFERENCE_FIELDS>;

const STORE_PREFERENCES = parseGraphql(
  `query StorePreferences($storeId: ID!) {
    storePreferences(storeId: $storeId) { ...StorePreferenceFields }
  }`,
  [PREFERENCE_FIELDS],
);

const SAVE_STORE_PREFERENCES = parseGraphql(
  `mutation SaveStorePreferences($storeId: ID!, $input: StorePreferencesInput!) {
    saveStorePreferences(storeId: $storeId, input: $input) { ...StorePreferenceFields }
  }`,
  [PREFERENCE_FIELDS],
);

/** What saving the preferences sends: only the fields that change. */
export type StorePreferencesInput = VariablesOf<typeof SAVE_STORE_PREFERENCES>['input'];

/**
 * The query key of the store's redirects (every search and page under it).
 *
 * @param storeId - The store.
 * @param parts - A search and a page, if any.
 * @returns The key.
 * @see buildOnlineStoreQueryKey - the online store's keys.
 */
export function buildRedirectQueryKey(storeId: string, ...parts: readonly unknown[]): unknown[] {
  return buildOnlineStoreQueryKey(storeId, 'redirects', ...parts);
}

/**
 * The query key of the store's preferences.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildPreferencesQueryKey(storeId: string): unknown[] {
  return buildOnlineStoreQueryKey(storeId, 'preferences');
}

/**
 * Reads a page of the store's redirects, newest first (97).
 *
 * @param storeId - The store.
 * @param search - Text in the old path or the target, if any.
 * @param page - The page, from 1.
 * @returns The page and the total.
 */
export async function requestRedirects(
  storeId: string,
  search: string,
  page: number,
): Promise<RedirectPageRecord> {
  return (await requestGraphql(REDIRECTS, { storeId, search: search || null, page })).redirects;
}

/**
 * Creates a redirect, or saves an existing one.
 *
 * @param storeId - The store.
 * @param redirectId - The redirect, or null for a new one.
 * @param input - The old path and its target.
 * @returns The saved redirect.
 * @throws GraphqlRequestError `VALIDATION` naming `from` or `to`, `PATH_TAKEN`, or
 *   `LIMIT_REACHED`.
 */
export async function saveRedirect(
  storeId: string,
  redirectId: string | null,
  input: RedirectInput,
): Promise<RedirectRecord> {
  return redirectId
    ? (await requestGraphql(UPDATE_REDIRECT, { storeId, id: redirectId, input })).updateRedirect
    : (await requestGraphql(CREATE_REDIRECT, { storeId, input })).createRedirect;
}

/**
 * Deletes redirects.
 *
 * @param storeId - The store.
 * @param ids - The redirects.
 * @returns How many were deleted.
 */
export async function deleteStoreRedirects(
  storeId: string,
  ids: readonly string[],
): Promise<number> {
  return (await requestGraphql(DELETE_REDIRECTS, { storeId, ids: [...ids] })).deleteRedirects;
}

/**
 * Imports a file's rows: new paths are added, known ones get the new target.
 *
 * @param storeId - The store.
 * @param rows - The rows, in the file's order (at most 1,000).
 * @returns What was added, updated and refused.
 * @throws GraphqlRequestError `LIMIT_REACHED` when the store would pass its limit.
 * @see readRedirectCsv - the rows from the file.
 */
export async function importStoreRedirects(
  storeId: string,
  rows: readonly RedirectInput[],
): Promise<RedirectImportReport> {
  return (await requestGraphql(IMPORT_REDIRECTS, { storeId, rows: [...rows] })).importRedirects;
}

/**
 * Reads the store's preferences (98); the password itself is never read back.
 *
 * @param storeId - The store.
 * @returns The preferences.
 */
export async function requestStorePreferences(storeId: string): Promise<StorePreferencesRecord> {
  return (await requestGraphql(STORE_PREFERENCES, { storeId })).storePreferences;
}

/**
 * Saves the preferences that changed.
 *
 * @param storeId - The store.
 * @param input - The changed fields (a new password only when one was typed).
 * @returns The preferences after the save.
 * @throws GraphqlRequestError `VALIDATION` naming the field (`password` when protection is
 *   turned on with no password).
 */
export async function writeStorePreferences(
  storeId: string,
  input: StorePreferencesInput,
): Promise<StorePreferencesRecord> {
  return (await requestGraphql(SAVE_STORE_PREFERENCES, { storeId, input })).saveStorePreferences;
}
