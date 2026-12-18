/**
 * GraphQL operations of the online store screens (93 themes, 19 theme editor; P3-06a),
 * typed from the API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';
import { IMAGE_FIELDS } from './products-api.ts';

/** Store facts the online store screens need: its address, languages and permissions. */
const ONLINE_STORE_CONTEXT = parseGraphql(`
  query OnlineStoreContext($id: ID!) {
    store(id: $id) {
      id name address storefrontUrl defaultLanguage languages
      permissions { area level export }
    }
  }
`);

/** The store as the online store screens read it. */
export type OnlineStoreContext = NonNullable<ResultOf<typeof ONLINE_STORE_CONTEXT>['store']>;

const DRAFT_FIELDS = parseGraphql(
  `
  fragment ThemeDraftFields on ThemeDraft {
    settings updatedAt publishedVersion unpublishedChanges images { ...ImageFields }
  }
`,
  [IMAGE_FIELDS],
);

/** The theme draft as the screens read it. */
export type ThemeDraftRecord = ResultOf<typeof DRAFT_FIELDS>;

const THEME_DRAFT = parseGraphql(
  `query ThemeDraft($storeId: ID!) { themeDraft(storeId: $storeId) { ...ThemeDraftFields } }`,
  [DRAFT_FIELDS],
);

const THEME_VERSIONS = parseGraphql(`
  query ThemeVersions($storeId: ID!) {
    themeVersions(storeId: $storeId) { version publishedAt publishedBy }
  }
`);

/** A published version as the editor's history lists it. */
export type ThemeVersionRecord = ResultOf<typeof THEME_VERSIONS>['themeVersions'][number];

const SAVE_THEME_DRAFT = parseGraphql(
  `mutation SaveThemeDraft($storeId: ID!, $settings: JSON!) {
    saveThemeDraft(storeId: $storeId, settings: $settings) { ...ThemeDraftFields }
  }`,
  [DRAFT_FIELDS],
);

const PUBLISH_THEME = parseGraphql(
  `mutation PublishTheme($storeId: ID!) { publishTheme(storeId: $storeId) { ...ThemeDraftFields } }`,
  [DRAFT_FIELDS],
);

const CREATE_THEME_PREVIEW = parseGraphql(`
  mutation CreateThemePreview($storeId: ID!) { createThemePreview(storeId: $storeId) { token expiresAt } }
`);

/**
 * The query key of an online store read.
 *
 * @param storeId - The store.
 * @param parts - What is read.
 * @returns The key.
 */
export function buildOnlineStoreQueryKey(storeId: string, ...parts: readonly unknown[]): unknown[] {
  return ['online-store', storeId, ...parts];
}

/**
 * Reads the store as the online store screens need it.
 *
 * @param storeId - The store.
 * @returns The store, or null when the person cannot see it.
 */
export async function fetchOnlineStoreContext(storeId: string): Promise<OnlineStoreContext | null> {
  return (await requestGraphql(ONLINE_STORE_CONTEXT, { id: storeId })).store;
}

/**
 * Reads the theme draft (93, 19).
 *
 * @param storeId - The store.
 * @returns The draft.
 */
export async function requestThemeDraft(storeId: string): Promise<ThemeDraftRecord> {
  return (await requestGraphql(THEME_DRAFT, { storeId })).themeDraft;
}

/**
 * Reads the published versions, newest first (the editor's history).
 *
 * @param storeId - The store.
 * @returns The versions.
 */
export async function requestThemeVersions(
  storeId: string,
): Promise<readonly ThemeVersionRecord[]> {
  return (await requestGraphql(THEME_VERSIONS, { storeId })).themeVersions;
}

/**
 * Saves the theme draft; the store changes only when it is published.
 *
 * @param storeId - The store.
 * @param settings - The settings, as the API's schema takes them.
 * @returns The saved draft.
 * @throws GraphqlRequestError naming the field the API refused.
 */
export async function saveThemeDraftSettings(
  storeId: string,
  settings: unknown,
): Promise<ThemeDraftRecord> {
  return (await requestGraphql(SAVE_THEME_DRAFT, { storeId, settings })).saveThemeDraft;
}

/**
 * Publishes the saved draft as the next version.
 *
 * @param storeId - The store.
 * @returns The draft after publishing (its new version).
 */
export async function publishThemeDraft(storeId: string): Promise<ThemeDraftRecord> {
  return (await requestGraphql(PUBLISH_THEME, { storeId })).publishTheme;
}

/**
 * Builds the address of the store showing the draft (ADR-0022): a fresh 30-minute preview.
 *
 * @param storeId - The store.
 * @param storefrontUrl - The store's address.
 * @param path - The page shown, e.g. `/`.
 * @returns The address for the editor's frame.
 */
export async function createThemePreviewUrl(
  storeId: string,
  storefrontUrl: string,
  path = '/',
): Promise<string> {
  const { token } = (await requestGraphql(CREATE_THEME_PREVIEW, { storeId })).createThemePreview;
  const url = new URL(path, storefrontUrl);
  url.searchParams.set('preview_theme', token);
  return url.toString();
}
