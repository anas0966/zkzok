// The online store's theme in memory for the admin's jsdom tests (P3-06a): the store as the
// online store screens read it, the theme draft, published versions and preview tokens.
import { buildGraphqlRefusal, buildGraphqlReply, createFakeImage } from './fake-catalog.ts';

/** The fake theme of the store the screens open. */
export const fakeOnlineStore: {
  /** The person's level on the store's settings. */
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
} = {
  level: 'edit',
  settings: {},
  images: [],
  updatedAt: null,
  publishedVersion: null,
  unpublishedChanges: false,
  versions: [],
  refuseSave: null,
  refusePublish: false,
  saves: [],
  previews: 0,
};

/**
 * Puts the fake theme back to a store never customized.
 */
export function resetFakeOnlineStore(): void {
  Object.assign(fakeOnlineStore, {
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
  });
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
            permissions: [{ area: 'settings', level: fakeOnlineStore.level, export: false }],
          }
        : null,
    });
  }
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
