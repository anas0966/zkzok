/**
 * The online store's preferences (P3-06d, screen 98): the home page's title and description,
 * the image shared links show, the password visitors need (kept as a hash, never read back),
 * and automatic redirects; and letting a visitor in with the password. Reading needs
 * `settings: view`, saving `settings: edit`, and nothing is written in an archived store.
 * @module online-store
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { listReadyMedia, type MediaAsset } from '../media/index.ts';
import { findTextLanguageProblem } from './localized-texts.ts';
import {
  parseStorePreferencesInput,
  StoreSettingsError,
  type StorePreferencesInput,
} from './redirect-rules.ts';
import { requireStoreSettingsAccess } from './redirects.ts';
import { storeAccess, storePreferences, type LocalizedTexts, type StoreTracker } from './schema.ts';
import { isTrackerIdValid } from './tracker-rules.ts';
import { createStoreAccessToken, hashStorePassword, verifyStorePassword } from './store-access.ts';

/** The preferences as screen 98 reads them. */
export interface StorePreferences {
  readonly homeTitle: LocalizedTexts;
  readonly homeDescription: LocalizedTexts;
  /** The ready image shared links show, if any. */
  readonly shareImage: MediaAsset | null;
  readonly passwordEnabled: boolean;
  /** Whether a password was ever set (its value never leaves the platform). */
  readonly passwordSet: boolean;
  readonly passwordMessage: LocalizedTexts;
  readonly autoRedirect: boolean;
  /** The store's trackers (P3-06e), in the order added. */
  readonly trackers: readonly StoreTracker[];
}

/** The preferences of a store that never saved any. */
const DEFAULT_PREFERENCES = {
  homeTitle: {},
  homeDescription: {},
  shareImageId: null,
  passwordEnabled: false,
  passwordMessage: {},
  autoRedirect: true,
  trackers: [],
} as const;

/**
 * Reads the preferences row (or the defaults) in a transaction.
 *
 * @param tx - The store's transaction, or a public store transaction.
 * @returns The stored values.
 */
export async function readPreferencesRow(tx: TenantTransaction): Promise<{
  readonly homeTitle: LocalizedTexts;
  readonly homeDescription: LocalizedTexts;
  readonly shareImageId: string | null;
  readonly passwordEnabled: boolean;
  readonly passwordMessage: LocalizedTexts;
  readonly autoRedirect: boolean;
  readonly trackers: readonly StoreTracker[];
}> {
  const [row] = await tx.select().from(storePreferences);
  return row ?? DEFAULT_PREFERENCES;
}

/**
 * Reads the preferences as the editor shows them.
 *
 * @param tx - The store's transaction.
 * @returns The preferences.
 */
async function describePreferences(tx: TenantTransaction): Promise<StorePreferences> {
  const [row, [access]] = await Promise.all([
    readPreferencesRow(tx),
    tx.select({ storeId: storeAccess.storeId }).from(storeAccess),
  ]);
  const [shareImage] = row.shareImageId ? await listReadyMedia(tx, [row.shareImageId]) : [];
  return {
    homeTitle: row.homeTitle,
    homeDescription: row.homeDescription,
    shareImage: shareImage ?? null,
    passwordEnabled: row.passwordEnabled,
    passwordSet: access !== undefined,
    passwordMessage: row.passwordMessage,
    autoRedirect: row.autoRedirect,
    trackers: row.trackers,
  };
}

/**
 * Checks a store's trackers: each provider once, and each id of its provider's shape.
 *
 * @param trackers - The trackers as sent.
 * @throws StoreSettingsError `VALIDATION` naming the tracker at fault (`trackers.1.trackerId`,
 *   `trackers.2.provider` for a repeated one).
 * @see isTrackerIdValid - the shapes.
 */
function checkStoreTrackers(trackers: readonly StoreTracker[]): void {
  const seen = new Set<string>();
  for (const [index, tracker] of trackers.entries()) {
    if (seen.has(tracker.provider)) {
      throw new StoreSettingsError('VALIDATION', `trackers.${String(index)}.provider`);
    }
    seen.add(tracker.provider);
    if (!isTrackerIdValid(tracker.provider, tracker.trackerId)) {
      throw new StoreSettingsError('VALIDATION', `trackers.${String(index)}.trackerId`);
    }
  }
}

/**
 * Reads the store's preferences.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs onlineStore: view).
 * @param storeId - The store.
 * @returns The preferences.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStorePreferences(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StorePreferences> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, describePreferences);
}

/**
 * Saves the store's preferences; a field left out keeps its value. A new password replaces
 * the old one's hash (ending every visitor's access); turning protection on needs one.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs onlineStore: edit).
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The preferences.
 * @throws StoreSettingsError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`homeTitle.fr`,
 *   `shareImageId`, `password`, `trackers.0.trackerId`).
 */
export async function saveStorePreferences(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: StorePreferencesInput,
): Promise<StorePreferences> {
  const scope = await requireStoreSettingsAccess(client, userId, storeId, 'edit');
  const parsed = parseStorePreferencesInput(input);
  for (const field of ['homeTitle', 'homeDescription', 'passwordMessage'] as const) {
    const texts = parsed[field];
    const language = texts ? findTextLanguageProblem(texts, scope.store, false) : null;
    if (language !== null) throw new StoreSettingsError('VALIDATION', `${field}.${language}`);
  }
  if (parsed.trackers) checkStoreTrackers(parsed.trackers);
  const passwordHash = parsed.password ? await hashStorePassword(parsed.password) : null;
  return runInTenantContext(client, scope.context, async (tx) => {
    if (parsed.shareImageId) {
      const [ready] = await listReadyMedia(tx, [parsed.shareImageId]);
      if (!ready) throw new StoreSettingsError('VALIDATION', 'shareImageId');
    }
    if (passwordHash) {
      await tx
        .insert(storeAccess)
        .values({ storeId, passwordHash })
        .onConflictDoUpdate({
          target: storeAccess.storeId,
          set: { passwordHash, updatedAt: new Date() },
        });
    }
    const current = await readPreferencesRow(tx);
    const [access] = await tx.select({ storeId: storeAccess.storeId }).from(storeAccess);
    const passwordEnabled = parsed.passwordEnabled ?? current.passwordEnabled;
    if (passwordEnabled && !access) throw new StoreSettingsError('VALIDATION', 'password');
    const values = {
      homeTitle: parsed.homeTitle ?? current.homeTitle,
      homeDescription: parsed.homeDescription ?? current.homeDescription,
      shareImageId: parsed.shareImageId === undefined ? current.shareImageId : parsed.shareImageId,
      passwordEnabled,
      passwordMessage: parsed.passwordMessage ?? current.passwordMessage,
      autoRedirect: parsed.autoRedirect ?? current.autoRedirect,
      trackers: [...(parsed.trackers ?? current.trackers)],
      updatedAt: new Date(),
      updatedBy: userId,
    };
    await tx
      .insert(storePreferences)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storePreferences.storeId, set: values });
    return describePreferences(tx);
  });
}

/**
 * Reads the store's password hash, in the store's own context (shoppers never read it).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns The hash, or null when no password was set.
 */
export async function readStorePasswordHash(
  client: DatabaseClient,
  storeId: string,
): Promise<string | null> {
  const [row] = await runInTenantContext(client, { storeId }, (tx) =>
    tx.select({ passwordHash: storeAccess.passwordHash }).from(storeAccess),
  );
  return row?.passwordHash ?? null;
}

/**
 * Lets a visitor into a password-protected store: the password checked against its hash, and
 * an access token bound to it (30 days).
 *
 * @param client - The database client.
 * @param accessKey - The access key.
 * @param storeId - The store.
 * @param password - The password the visitor typed.
 * @returns The token and when it expires, or null for a wrong password (or none set).
 * @see verifyStoreAccessToken - the token's check.
 */
export async function createPasswordAccess(
  client: DatabaseClient,
  accessKey: Buffer,
  storeId: string,
  password: string,
): Promise<{ readonly token: string; readonly expiresAt: Date } | null> {
  const hash = await readStorePasswordHash(client, storeId);
  if (!hash || password.length > 100 || !(await verifyStorePassword(password, hash))) {
    return null;
  }
  return createStoreAccessToken(accessKey, storeId, hash);
}
