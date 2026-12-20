/**
 * Texts kept per store language (content pages, P3-06b; menus, P3-06c): their schema, the
 * check of their languages against the store's, and the access check that reads those
 * languages with the person's right to the online store.
 * @module online-store
 */
import type { DatabaseClient } from '@zkzok/db';
import { DEFAULT_LOCALE } from '@zkzok/i18n/locales';
import { z } from 'zod';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaRefusal,
} from '../permissions/index.ts';

/** The store's languages, as a save checks texts against them. */
export interface StoreLanguages {
  readonly languages: readonly string[];
  readonly defaultLanguage: string;
}

/**
 * Texts by language, each limited in length; empty ones are dropped. Which languages are
 * allowed depends on the store, so `findTextLanguageProblem` checks them after.
 *
 * @param max - The longest text.
 * @returns The schema.
 */
export function createLocalizedTexts(
  max: number,
): z.ZodPipe<
  z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>,
  z.ZodTransform<Record<string, string>, Record<string, string>>
> {
  return z
    .record(z.string().max(10), z.string().trim().max(max))
    .default({})
    .transform((texts) =>
      Object.fromEntries(Object.entries(texts).filter(([, text]) => text !== '')),
    );
}

/**
 * Finds the language at fault in some texts: one the store does not offer, or, when the text
 * is required, the store's own when it is missing.
 *
 * @param texts - The texts by language.
 * @param store - The store's languages.
 * @param required - Whether the store's own language needs a text.
 * @returns The language at fault, or null.
 */
export function findTextLanguageProblem(
  texts: Readonly<Partial<Record<string, string>>>,
  store: StoreLanguages,
  required: boolean,
): string | null {
  const stray = Object.keys(texts).find((language) => !store.languages.includes(language));
  if (stray !== undefined) return stray;
  return required && !texts[store.defaultLanguage] ? store.defaultLanguage : null;
}

/**
 * Checks the person's access to the store's online store content (pages, menus, redirects,
 * preferences: the `onlineStore` area since P3-10) and reads the store's languages.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @returns The store's tenant context and languages, or why it was refused.
 * @see resolveStoreAreaScope - the access check.
 */
export async function resolveOnlineStoreScope(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<
  | {
      readonly context: {
        readonly userId: string;
        readonly accountId: string;
        readonly storeId: string;
      };
      readonly store: StoreLanguages;
    }
  | StoreAreaRefusal
> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'onlineStore', required);
  if (typeof scope === 'string') return scope;
  // A store still in setup may not have chosen its languages yet: the platform's then.
  const defaultLanguage = scope.store.defaultLanguage ?? DEFAULT_LOCALE;
  const languages = scope.store.languages.length > 0 ? scope.store.languages : [defaultLanguage];
  return { context: scope.context, store: { languages, defaultLanguage } };
}
