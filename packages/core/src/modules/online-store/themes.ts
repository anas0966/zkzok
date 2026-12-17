/**
 * A store's theme settings (P3-04b): the draft the merchant edits, and publishing it as a
 * numbered version the storefront shows. Reading needs `settings: view`, saving and
 * publishing `settings: edit` (the online store's own area comes with P3-10).
 * @module online-store
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { desc, sql } from 'drizzle-orm';
import { listReadyMedia } from '../media/index.ts';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import { themeDrafts, themeVersionMedia, themeVersions } from './schema.ts';
import {
  listThemeSettingsMedia,
  parseThemeSettings,
  readStoredThemeSettings,
  ThemeError,
  type ThemeSettings,
} from './theme-settings.ts';

/** The draft as the theme screen shows it. */
export interface ThemeDraft {
  readonly settings: ThemeSettings;
  /** When it was last saved; null before the first save. */
  readonly updatedAt: Date | null;
  /** The newest published version, if any. */
  readonly publishedVersion: number | null;
  /** Whether the draft differs from what the store shows. */
  readonly unpublishedChanges: boolean;
}

/** The only theme in phase 3. */
const DEFAULT_THEME_NAME = 'default';

/**
 * Checks the person's access to the store's settings.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to save or publish.
 * @returns The store's tenant context.
 * @throws ThemeError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requireThemeAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
) {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new ThemeError(scope);
  return scope.context;
}

/**
 * Reads the draft and the newest published version, in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @returns The draft.
 */
async function readDraftState(tx: TenantTransaction): Promise<ThemeDraft> {
  const [[draft], [latest]] = await Promise.all([
    tx.select().from(themeDrafts),
    tx.select().from(themeVersions).orderBy(desc(themeVersions.version)).limit(1),
  ]);
  const settings = readStoredThemeSettings(draft?.settings);
  return {
    settings,
    updatedAt: draft?.updatedAt ?? null,
    publishedVersion: latest?.version ?? null,
    unpublishedChanges: draft
      ? JSON.stringify(draft.settings) !== JSON.stringify(latest?.settings ?? null)
      : false,
  };
}

/**
 * Reads the store's theme draft (screen 93, P3-06).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The draft, its published version, and whether it has unpublished changes.
 * @throws ThemeError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readThemeDraft(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<ThemeDraft> {
  const context = await requireThemeAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, readDraftState);
}

/**
 * Saves the theme draft as sent (the store does not change until it is published). Every
 * image must be one of the store's ready images.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param input - The settings.
 * @returns The draft.
 * @throws ThemeError `VALIDATION` naming the field (an image not the store's:
 *   `hero.imageId`), `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see parseThemeSettings - what may be saved.
 */
export async function saveThemeDraft(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: unknown,
): Promise<ThemeDraft> {
  const context = await requireThemeAccess(client, userId, storeId, 'edit');
  const settings = parseThemeSettings(input);
  return runInTenantContext(client, context, async (tx) => {
    const wanted = listThemeSettingsMedia(settings);
    const ready = new Set((await listReadyMedia(tx, wanted)).map((asset) => asset.id));
    for (const [field, id] of [
      ['hero.imageId', settings.hero?.imageId],
      ['story.imageId', settings.story?.imageId],
    ] as const) {
      if (id && !ready.has(id)) throw new ThemeError('VALIDATION', field);
    }
    await tx
      .insert(themeDrafts)
      .values({ storeId, theme: DEFAULT_THEME_NAME, settings, updatedBy: userId })
      .onConflictDoUpdate({
        target: themeDrafts.storeId,
        set: { settings, updatedAt: sql`now()`, updatedBy: userId },
      });
    return readDraftState(tx);
  });
}

/**
 * Publishes the draft as the next version: the store shows it from now on. Versions never
 * change; the draft's lock and the (store, version) key keep two publications apart.
 *
 * @param client - The database client.
 * @param userId - Who publishes (needs settings: edit).
 * @param storeId - The store.
 * @returns The new version's number.
 * @throws ThemeError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see readPublishedTheme - what the storefront reads.
 */
export async function publishTheme(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<{ readonly version: number }> {
  const context = await requireThemeAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, context, async (tx) => {
    // The draft row (created empty when missing) serializes publications of this store.
    await tx.insert(themeDrafts).values({ storeId }).onConflictDoNothing();
    const [draft] = await tx.select().from(themeDrafts).for('update');
    const [latest] = await tx
      .select({ version: themeVersions.version })
      .from(themeVersions)
      .orderBy(desc(themeVersions.version))
      .limit(1);
    const version = (latest?.version ?? 0) + 1;
    const settings = readStoredThemeSettings(draft?.settings);
    await tx.insert(themeVersions).values({
      storeId,
      version,
      theme: draft?.theme ?? DEFAULT_THEME_NAME,
      settings,
      publishedBy: userId,
    });
    const images = (await listReadyMedia(tx, listThemeSettingsMedia(settings))).map((asset) => ({
      storeId,
      version,
      mediaId: asset.id,
    }));
    if (images.length > 0) await tx.insert(themeVersionMedia).values(images);
    return { version };
  });
}

/**
 * Reads the store's newest published theme version, in the public store context.
 *
 * @param tx - A public store transaction.
 * @returns Its number and settings, or null before the first publication.
 */
export async function readPublishedTheme(
  tx: TenantTransaction,
): Promise<{ readonly version: number; readonly settings: ThemeSettings } | null> {
  const [latest] = await tx
    .select({ version: themeVersions.version, settings: themeVersions.settings })
    .from(themeVersions)
    .orderBy(desc(themeVersions.version))
    .limit(1);
  return latest
    ? { version: latest.version, settings: readStoredThemeSettings(latest.settings) }
    : null;
}
