// The online store's theme in memory for the admin's jsdom tests (P3-06a): the store as the
// online store screens read it, the theme draft, published versions, preview tokens, content
// pages (P3-06b), navigation menus (P3-06c), redirects and preferences (P3-06d).
import { buildGraphqlRefusal, buildGraphqlReply, createFakeImage } from './fake-catalog.ts';

/** The fake store's online store state. */
interface FakeOnlineStore {
  /** The person's level on the store's online store (P3-10). */
  level: 'view' | 'edit';
  settings: Record<string, unknown>;
  images: Record<string, unknown>[];
  updatedAt: string | null;
  publishedVersion: number | null;
  unpublishedChanges: boolean;
  versions: { version: number; publishedAt: string; publishedBy: string | null }[];
  /** The field the next save refuses, if any. */
  refuseSave: string | null;
  /** Whether the next publish fails. */
  refusePublish: boolean;
  /** The settings saved, as sent. */
  saves: unknown[];
  /** The previews made so far. */
  previews: number;
  /** Content pages (P3-06b), as the API answers them. */
  pages: Record<string, unknown>[];
  /** The page inputs saved, as sent. */
  pageSaves: unknown[];
  /** Navigation menus (P3-06c), as the API answers them. */
  menus: Record<string, unknown>[];
  /** The menu inputs saved, as sent. */
  menuSaves: unknown[];
  /** Redirects (P3-06d), as the API answers them, newest first. */
  redirects: Record<string, unknown>[];
  /** The rows imported, as sent. */
  redirectImports: unknown[];
  /** The store's preferences (P3-06d), as the API answers them. */
  preferences: Record<string, unknown>;
  /** The preference inputs saved, as sent. */
  preferenceSaves: Record<string, unknown>[];
  /** Search synonym groups (P5-11), as the API answers them, last edited first. */
  synonyms: { id: string; words: string[]; updatedAt: string }[];
}

/** A store's preferences before any change. */
const DEFAULT_PREFERENCES = {
  homeTitle: {},
  homeDescription: {},
  passwordEnabled: false,
  passwordSet: false,
  passwordMessage: {},
  autoRedirect: true,
  shareImage: null,
  trackers: [],
};

/**
 * Builds the state of a store never customized: no theme changes, pages, menus or redirects.
 *
 * @returns The state.
 */
function createFreshOnlineStore(): FakeOnlineStore {
  return {
    level: 'edit',
    settings: {},
    images: [createFakeImage('img-hero')],
    updatedAt: null,
    publishedVersion: null,
    unpublishedChanges: false,
    versions: [],
    refuseSave: null,
    refusePublish: false,
    saves: [],
    previews: 0,
    pages: [],
    pageSaves: [],
    menus: [],
    menuSaves: [],
    redirects: [],
    redirectImports: [],
    preferences: { ...DEFAULT_PREFERENCES },
    preferenceSaves: [],
    synonyms: [],
  };
}

/** The fake theme of the store the screens open. */
export const fakeOnlineStore: FakeOnlineStore = createFreshOnlineStore();

/**
 * Puts the fake theme back to a store never customized.
 */
export function resetFakeOnlineStore(): void {
  Object.assign(fakeOnlineStore, createFreshOnlineStore());
}

/**
 * A redirect as the API answers it, with defaults for what a test does not care about.
 *
 * @param fields - The fields to set.
 * @returns The redirect.
 */
export function createFakeRedirect(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    id: `redirect-${String(fakeOnlineStore.redirects.length + 1)}`,
    fromPath: '/old',
    toPath: '/new',
    source: 'manual',
    visits: 0,
    createdAt: '2026-12-19T10:00:00.000Z',
    ...fields,
  };
}

/**
 * Answers the redirect and preference operations (P3-06d): a path that has a redirect is
 * refused, as is a path that does not start with `/`.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
function answerStoreSettingsGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const reply = buildGraphqlReply;
  if (query.includes('query Redirects')) {
    const search = typeof variables['search'] === 'string' ? variables['search'] : '';
    const items = fakeOnlineStore.redirects.filter((row) =>
      `${String(row['fromPath'])} ${String(row['toPath'])}`.includes(search),
    );
    return reply({ redirects: { items, total: items.length, page: 1, pageSize: 50 } });
  }
  if (query.includes('mutation CreateRedirect') || query.includes('mutation UpdateRedirect')) {
    const input = variables['input'] as { from: string; to: string };
    if (!input.from.startsWith('/')) return buildGraphqlRefusal('VALIDATION', 'from');
    const taken = fakeOnlineStore.redirects.some(
      (row) => row['fromPath'] === input.from && row['id'] !== variables['id'],
    );
    if (taken) return buildGraphqlRefusal('PATH_TAKEN');
    const existing = fakeOnlineStore.redirects.find((row) => row['id'] === variables['id']);
    const saved = {
      ...(existing ?? createFakeRedirect({})),
      fromPath: input.from,
      toPath: input.to,
    };
    fakeOnlineStore.redirects = existing
      ? fakeOnlineStore.redirects.map((row) => (row === existing ? saved : row))
      : [saved, ...fakeOnlineStore.redirects];
    return reply({ [existing ? 'updateRedirect' : 'createRedirect']: saved });
  }
  if (query.includes('mutation DeleteRedirects')) {
    const ids = variables['ids'] as string[];
    const before = fakeOnlineStore.redirects.length;
    fakeOnlineStore.redirects = fakeOnlineStore.redirects.filter(
      (row) => !ids.includes(String(row['id'])),
    );
    return reply({ deleteRedirects: before - fakeOnlineStore.redirects.length });
  }
  if (query.includes('mutation ImportRedirects')) {
    const rows = variables['rows'] as { from: string; to: string }[];
    fakeOnlineStore.redirectImports.push(rows);
    const refused = rows.flatMap((row, index) =>
      row.from.startsWith('/') ? [] : [{ line: index + 1, field: 'from' }],
    );
    return reply({
      importRedirects: { created: rows.length - refused.length, updated: 0, refused },
    });
  }
  const synonyms = answerSynonymGraphql(query, variables);
  if (synonyms) return synonyms;
  if (query.includes('query StorePreferences')) {
    return reply({ storePreferences: fakeOnlineStore.preferences });
  }
  if (query.includes('mutation SaveStorePreferences')) {
    const input = { ...(variables['input'] as Record<string, unknown>) };
    fakeOnlineStore.preferenceSaves.push(input);
    const { password, shareImageId, ...rest } = input;
    fakeOnlineStore.preferences = {
      ...fakeOnlineStore.preferences,
      ...rest,
      ...(password ? { passwordSet: true } : {}),
      ...(shareImageId === undefined
        ? {}
        : {
            shareImage:
              typeof shareImageId === 'string'
                ? { ...createFakeImage(shareImageId), url: 'http://images.test/share.webp' }
                : null,
          }),
    };
    return reply({ saveStorePreferences: fakeOnlineStore.preferences });
  }
  return null;
}

/**
 * Answers the search synonym operations (P5-11): a group needs two different words (case
 * aside, as the platform compares them).
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
function answerSynonymGraphql(query: string, variables: Record<string, unknown>): Response | null {
  const reply = buildGraphqlReply;
  if (query.includes('query SearchSynonyms')) {
    return reply({ searchSynonyms: fakeOnlineStore.synonyms });
  }
  if (
    query.includes('mutation CreateSearchSynonyms') ||
    query.includes('mutation UpdateSearchSynonyms')
  ) {
    const words = variables['words'] as string[];
    if (new Set(words.map((word) => word.toLowerCase())).size < 2)
      return buildGraphqlRefusal('VALIDATION', 'words');
    const existing = fakeOnlineStore.synonyms.find((group) => group.id === variables['id']);
    const saved = {
      id: existing?.id ?? `synonyms-${String(fakeOnlineStore.synonyms.length + 1)}`,
      words,
      updatedAt: '2026-12-22T10:00:00.000Z',
    };
    fakeOnlineStore.synonyms = [
      saved,
      ...fakeOnlineStore.synonyms.filter((group) => group.id !== saved.id),
    ];
    return reply({ [existing ? 'updateSearchSynonyms' : 'createSearchSynonyms']: saved });
  }
  if (query.includes('mutation DeleteSearchSynonyms')) {
    const ids = variables['ids'] as string[];
    const before = fakeOnlineStore.synonyms.length;
    fakeOnlineStore.synonyms = fakeOnlineStore.synonyms.filter((group) => !ids.includes(group.id));
    return reply({ deleteSearchSynonyms: before - fakeOnlineStore.synonyms.length });
  }
  return null;
}

let nextPage = 0;

/**
 * A content page as the API answers it, with defaults for what a test does not care about.
 *
 * @param fields - The fields to set.
 * @returns The page.
 */
export function createFakeContentPage(fields: Record<string, unknown>): Record<string, unknown> {
  nextPage += 1;
  return {
    id: `page-${String(nextPage)}`,
    handle: `page-${String(nextPage)}`,
    template: 'page',
    title: {},
    bodyHtml: {},
    seoTitle: {},
    seoDescription: {},
    published: true,
    publishAt: null,
    visible: true,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...fields,
  };
}

/**
 * Answers the content page operations (P3-06b) against the fake pages.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
function answerContentPageGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const reply = buildGraphqlReply;
  const ids = (variables['ids'] ?? []) as string[];
  if (query.includes('query ContentPages')) return reply({ contentPages: fakeOnlineStore.pages });
  if (query.includes('query ContentPage(')) {
    const found = fakeOnlineStore.pages.find((page) => page['id'] === variables['id']);
    return found ? reply({ contentPage: found }) : buildGraphqlRefusal('NOT_FOUND');
  }
  if (
    query.includes('mutation CreateContentPage') ||
    query.includes('mutation UpdateContentPage')
  ) {
    const input = variables['input'] as Record<string, unknown>;
    fakeOnlineStore.pageSaves.push(input);
    if (input['handle'] === 'taken') return buildGraphqlRefusal('HANDLE_TAKEN', 'handle');
    const existing = fakeOnlineStore.pages.find((page) => page['id'] === variables['id']);
    const title = input['title'] as Record<string, string>;
    const saved = createFakeContentPage({
      ...existing,
      ...input,
      handle: input['handle'] ?? existing?.['handle'] ?? title['ar'] ?? 'page',
      updatedAt: '2026-12-18T10:00:00.000Z',
    });
    fakeOnlineStore.pages = existing
      ? fakeOnlineStore.pages.map((page) => (page === existing ? saved : page))
      : [saved, ...fakeOnlineStore.pages];
    return reply({ [existing ? 'updateContentPage' : 'createContentPage']: saved });
  }
  if (query.includes('mutation SetContentPagesPublished')) {
    const published = variables['published'] as boolean;
    let changed = 0;
    fakeOnlineStore.pages = fakeOnlineStore.pages.map((page) => {
      if (!ids.includes(String(page['id'])) || page['published'] === published) return page;
      changed += 1;
      return { ...page, published, visible: published };
    });
    return reply({ setContentPagesPublished: changed });
  }
  if (query.includes('mutation DeleteContentPages')) {
    const before = fakeOnlineStore.pages.length;
    fakeOnlineStore.pages = fakeOnlineStore.pages.filter(
      (page) => !ids.includes(String(page['id'])),
    );
    return reply({ deleteContentPages: before - fakeOnlineStore.pages.length });
  }
  return null;
}

/**
 * The draft as the API answers it.
 *
 * @returns The draft.
 */
function readFakeDraft(): Record<string, unknown> {
  const { settings, images, updatedAt, publishedVersion, unpublishedChanges } = fakeOnlineStore;
  return { settings, images, updatedAt, publishedVersion, unpublishedChanges };
}

/**
 * Answers the menu operations (P3-06c) against the fake menus.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
function answerMenuGraphql(query: string, variables: Record<string, unknown>): Response | null {
  const reply = buildGraphqlReply;
  if (query.includes('query Menus')) return reply({ menus: fakeOnlineStore.menus });
  if (query.includes('mutation CreateMenu') || query.includes('mutation UpdateMenu')) {
    const input = variables['input'] as Record<string, unknown>;
    fakeOnlineStore.menuSaves.push(input);
    const existing = fakeOnlineStore.menus.find((menu) => menu['id'] === variables['id']);
    const saved = {
      id: existing?.['id'] ?? `menu-${String(fakeOnlineStore.menus.length + 1)}`,
      handle: 'menu',
      targets: existing?.['targets'] ?? [],
      updatedAt: '2026-12-19T10:00:00.000Z',
      ...input,
    };
    fakeOnlineStore.menus = existing
      ? fakeOnlineStore.menus.map((menu) => (menu === existing ? saved : menu))
      : [...fakeOnlineStore.menus, saved];
    return reply({ [existing ? 'updateMenu' : 'createMenu']: saved });
  }
  if (query.includes('mutation DeleteMenu')) {
    fakeOnlineStore.menus = fakeOnlineStore.menus.filter((menu) => menu['id'] !== variables['id']);
    return reply({ deleteMenu: true });
  }
  return null;
}

/**
 * Answers the online store operations (P3-06a) against the fake theme.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @param store - The store the screens open.
 * @returns The response, or `null` for another operation.
 */
export function answerOnlineStoreGraphql(
  query: string,
  variables: Record<string, unknown>,
  store: Record<string, unknown> | undefined,
): Response | null {
  const reply = buildGraphqlReply;
  const refuse = buildGraphqlRefusal;
  if (query.includes('query OnlineStoreContext')) {
    return reply({
      store: store
        ? {
            ...store,
            storefrontUrl: `https://${String(store['subdomain'])}.zkzok.test`,
            permissions: [{ area: 'onlineStore', level: fakeOnlineStore.level, export: false }],
          }
        : null,
    });
  }
  const page = answerContentPageGraphql(query, variables);
  if (page) return page;
  const menu = answerMenuGraphql(query, variables);
  if (menu) return menu;
  const settings = answerStoreSettingsGraphql(query, variables);
  if (settings) return settings;
  if (query.includes('query ThemeDraft')) return reply({ themeDraft: readFakeDraft() });
  if (query.includes('query ThemeVersions')) {
    return reply({ themeVersions: fakeOnlineStore.versions });
  }
  if (query.includes('mutation SaveThemeDraft')) {
    if (fakeOnlineStore.refuseSave) return refuse('INVALID_INPUT', fakeOnlineStore.refuseSave);
    fakeOnlineStore.saves.push(variables['settings']);
    fakeOnlineStore.settings = variables['settings'] as Record<string, unknown>;
    fakeOnlineStore.updatedAt = '2026-12-18T10:00:00.000Z';
    fakeOnlineStore.unpublishedChanges = true;
    return reply({ saveThemeDraft: readFakeDraft() });
  }
  if (query.includes('mutation PublishTheme')) {
    if (fakeOnlineStore.refusePublish) return refuse('INTERNAL');
    const version = (fakeOnlineStore.publishedVersion ?? 0) + 1;
    fakeOnlineStore.publishedVersion = version;
    fakeOnlineStore.unpublishedChanges = false;
    fakeOnlineStore.versions.unshift({
      version,
      publishedAt: '2026-12-18T11:00:00.000Z',
      publishedBy: 'Huda Saleh',
    });
    return reply({ publishTheme: readFakeDraft() });
  }
  if (query.includes('mutation CreateThemePreview')) {
    // The real token can repeat within a second; the fake repeats always, which the frame must survive.
    fakeOnlineStore.previews += 1;
    return reply({
      createThemePreview: { token: 'v1.store.1.sig', expiresAt: '2026-12-18T10:30:00.000Z' },
    });
  }
  return null;
}
