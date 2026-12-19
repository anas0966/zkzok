/**
 * Pure rules of redirects and the online store's preferences (P3-06d): limits, normalizing an
 * old path, checking a target (no open redirect, no loop), and the preferences' input.
 * @module online-store
 */
import { TRACKER_PROVIDERS } from './tracker-rules.ts';
import { z } from 'zod';
import { parseServiceInput, ServiceError } from '../../errors.ts';
import { createLocalizedTexts } from './localized-texts.ts';

/** Why a redirect or preferences request was refused. */
export type StoreSettingsErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'PATH_TAKEN' | 'LIMIT_REACHED';

/** A refused redirect or preferences request. */
export class StoreSettingsError extends ServiceError<StoreSettingsErrorCode> {}

/** How many redirects a store may have, and how long their paths may be. */
export const REDIRECT_LIMITS = {
  perStore: 10_000,
  pathLength: 2048,
  /** Rows one import may hold. */
  importRows: 1000,
  /** Redirects one deletion may touch. */
  perAction: 250,
  /** The days the visits count covers. */
  visitDays: 30,
} as const;

/** Where a redirect came from. */
export const REDIRECT_SOURCES = ['manual', 'import', 'automatic'] as const;

/** One source. */
export type RedirectSource = (typeof REDIRECT_SOURCES)[number];

/** A target the merchant wrote: an address (`https://…`) or a path of the store (not `//…`). */
const REDIRECT_TARGET = /^(?:https?:\/\/[^\s/][^\s]*|\/(?!\/)[^\s]*)$/u;

/**
 * Normalizes an old path so it compares with the paths shoppers ask: trimmed, without its
 * query or fragment, decoded (`/قميص`), and without a trailing `/` (except the home page).
 *
 * @param path - The path as written or asked.
 * @returns The path, or null when it is not a path of the store (`https://…`, `//…`, `x`).
 */
export function normalizeRedirectPath(path: string): string | null {
  const bare = path.trim().replace(/[?#].*$/su, '');
  if (!bare.startsWith('/') || bare.startsWith('//') || /\s/u.test(bare)) return null;
  let decoded = bare;
  try {
    decoded = decodeURI(bare);
  } catch {
    // A malformed escape stays as written: it can only match itself.
  }
  const trimmed = decoded.replace(/\/+$/u, '') || '/';
  return trimmed.length <= REDIRECT_LIMITS.pathLength ? trimmed : null;
}

/** A redirect as sent by the admin or a CSV row. */
export interface RedirectInput {
  readonly from: string;
  readonly to: string;
}

/**
 * Checks a redirect: a path of the store from, a path or address to, and not to itself.
 *
 * @param input - The old path and the target.
 * @returns The normalized old path, and the target as written.
 * @throws StoreSettingsError `VALIDATION` (`from`, `to`).
 */
export function parseRedirectInput(input: RedirectInput): {
  readonly fromPath: string;
  readonly toPath: string;
} {
  const fromPath = normalizeRedirectPath(input.from);
  if (fromPath === null) throw new StoreSettingsError('VALIDATION', 'from');
  const toPath = input.to.trim();
  if (toPath.length > REDIRECT_LIMITS.pathLength || !REDIRECT_TARGET.test(toPath)) {
    throw new StoreSettingsError('VALIDATION', 'to');
  }
  // A path of the store kept as written (with its query); one that is the old path loops.
  if (toPath.startsWith('/') && normalizeRedirectPath(toPath) === fromPath) {
    throw new StoreSettingsError('VALIDATION', 'to');
  }
  return { fromPath, toPath };
}

/** Ids of the redirects a deletion touches. */
const REDIRECT_IDS = z.array(z.uuid()).max(REDIRECT_LIMITS.perAction);

/**
 * Validates the ids of a deletion.
 *
 * @param ids - The redirects.
 * @returns The ids.
 * @throws StoreSettingsError `VALIDATION` (`ids`).
 */
export function parseRedirectIds(ids: readonly string[]): string[] {
  return parseServiceInput(REDIRECT_IDS, ids, () => new StoreSettingsError('VALIDATION', 'ids'));
}

/** What saving the preferences takes; a field left out keeps its value. */
const PREFERENCES_INPUT = z.object({
  homeTitle: createLocalizedTexts(70).optional(),
  homeDescription: createLocalizedTexts(320).optional(),
  shareImageId: z.uuid().nullable().optional(),
  passwordEnabled: z.boolean().optional(),
  /** A new password; the old one stays when absent. */
  password: z.string().min(8).max(100).optional(),
  passwordMessage: createLocalizedTexts(300).optional(),
  autoRedirect: z.boolean().optional(),
  /** The whole list of trackers (P3-06e): each provider once, its id of the right shape. */
  trackers: z
    .array(
      z.strictObject({
        provider: z.enum(TRACKER_PROVIDERS),
        trackerId: z.string().trim().max(64),
        enabled: z.boolean(),
      }),
    )
    .max(TRACKER_PROVIDERS.length)
    .optional(),
});

/** The preferences as sent by the admin. */
export type StorePreferencesInput = z.input<typeof PREFERENCES_INPUT>;

/** The preferences as checked. */
export type ParsedStorePreferences = z.output<typeof PREFERENCES_INPUT>;

/**
 * Validates the preferences' input, naming the first field at fault.
 *
 * @param input - The input.
 * @returns The checked input.
 * @throws StoreSettingsError `VALIDATION` naming the field (`homeTitle.ar`, `password`).
 */
export function parseStorePreferencesInput(input: StorePreferencesInput): ParsedStorePreferences {
  return parseServiceInput(
    PREFERENCES_INPUT,
    input,
    (field) => new StoreSettingsError('VALIDATION', field),
  );
}
