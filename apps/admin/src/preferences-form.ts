/**
 * The preferences screen's form (P3-06d, screen 98): the home page's listing and the visitors'
 * message by language, the share image, and the password protection; and what a save sends
 * (only what changed, and a new password only when one was typed). And the trackers (P3-06e):
 * added, edited, turned on or off, and removed, each provider once.
 * @module admin
 */
import type { TrackerProvider } from '@zkzok/core/online-store/trackers';
import { readPageTexts, type PageTexts } from './content-page-form.ts';
import type { StorePreferencesInput, StorePreferencesRecord } from './redirects-api.ts';

/** The longest texts, as the platform takes them (`PREFERENCES_INPUT`). */
export const PREFERENCE_LIMITS = {
  homeTitle: 70,
  homeDescription: 320,
  passwordMessage: 300,
  passwordMin: 8,
  passwordMax: 100,
} as const;

/** The texts the screen edits in each store language. */
export type PreferenceTextField = 'homeTitle' | 'homeDescription' | 'passwordMessage';

/** The share image as the screen shows it. */
export interface ShareImageForm {
  readonly id: string;
  readonly url: string;
}

/** A tracker as the screen edits it. */
export interface TrackerForm {
  readonly provider: TrackerProvider;
  readonly trackerId: string;
  readonly enabled: boolean;
}

/** The screen's form. */
export interface PreferencesForm {
  readonly homeTitle: PageTexts;
  readonly homeDescription: PageTexts;
  readonly passwordMessage: PageTexts;
  readonly passwordEnabled: boolean;
  /** A new password, or `''` to keep the one set. */
  readonly password: string;
  readonly shareImage: ShareImageForm | null;
  /** The store's trackers, in the order added (P3-06e). */
  readonly trackers: readonly TrackerForm[];
}

/**
 * Turns the saved preferences into the form (no password: it is never read back).
 *
 * @param saved - The preferences as the API sends them.
 * @returns The form.
 */
export function convertPreferencesToForm(saved: StorePreferencesRecord): PreferencesForm {
  return {
    homeTitle: readPageTexts(saved.homeTitle),
    homeDescription: readPageTexts(saved.homeDescription),
    passwordMessage: readPageTexts(saved.passwordMessage),
    passwordEnabled: saved.passwordEnabled,
    password: '',
    shareImage: saved.shareImage ? { id: saved.shareImage.id, url: saved.shareImage.url } : null,
    trackers: saved.trackers.map(({ provider, trackerId, enabled }) => ({
      provider,
      trackerId,
      enabled,
    })),
  };
}

/**
 * Writes a text in one language, keeping the others; the form itself is not changed.
 *
 * @param form - The form.
 * @param field - The text.
 * @param locale - The language.
 * @param value - The new text.
 * @returns The new form.
 */
export function writePreferenceText(
  form: PreferencesForm,
  field: PreferenceTextField,
  locale: string,
  value: string,
): PreferencesForm {
  return { ...form, [field]: { ...form[field], [locale]: value } };
}

/**
 * Checks the form before it is sent: a protection turned on needs a password (a new one, or
 * one set before), and a new password has 8 to 100 characters.
 *
 * @param form - The form.
 * @param passwordSet - Whether the store has a password already.
 * @returns The field at fault (`password`), or null.
 */
export function findPreferencesProblem(
  form: PreferencesForm,
  passwordSet: boolean,
): 'password' | null {
  const { length } = form.password;
  if (
    length > 0 &&
    (length < PREFERENCE_LIMITS.passwordMin || length > PREFERENCE_LIMITS.passwordMax)
  ) {
    return 'password';
  }
  return form.passwordEnabled && !passwordSet && length === 0 ? 'password' : null;
}

/**
 * Builds what a save sends: only the fields that changed since the last save.
 *
 * @param saved - The form as last saved.
 * @param form - The form now.
 * @returns The changes (empty when nothing changed).
 */
export function convertPreferencesFormToInput(
  saved: PreferencesForm,
  form: PreferencesForm,
): StorePreferencesInput {
  const hasChanged = (field: keyof PreferencesForm) =>
    JSON.stringify(saved[field]) !== JSON.stringify(form[field]);
  return {
    ...(hasChanged('homeTitle') ? { homeTitle: form.homeTitle } : {}),
    ...(hasChanged('homeDescription') ? { homeDescription: form.homeDescription } : {}),
    ...(hasChanged('passwordMessage') ? { passwordMessage: form.passwordMessage } : {}),
    ...(hasChanged('passwordEnabled') ? { passwordEnabled: form.passwordEnabled } : {}),
    ...(form.password ? { password: form.password } : {}),
    ...(hasChanged('shareImage') ? { shareImageId: form.shareImage?.id ?? null } : {}),
    ...(hasChanged('trackers') ? { trackers: [...form.trackers] } : {}),
  };
}

/**
 * Adds a tracker, or replaces the one of the same provider (keeping its place).
 *
 * @param trackers - The trackers.
 * @param tracker - The tracker to add or edit.
 * @returns The new list.
 */
export function writeTracker(
  trackers: readonly TrackerForm[],
  tracker: TrackerForm,
): TrackerForm[] {
  return trackers.some((entry) => entry.provider === tracker.provider)
    ? trackers.map((entry) => (entry.provider === tracker.provider ? tracker : entry))
    : [...trackers, tracker];
}

/**
 * Removes a provider's tracker.
 *
 * @param trackers - The trackers.
 * @param provider - The tracker to remove.
 * @returns The new list.
 */
export function removeTracker(
  trackers: readonly TrackerForm[],
  provider: TrackerProvider,
): TrackerForm[] {
  return trackers.filter((entry) => entry.provider !== provider);
}
