/**
 * The platform admin's messages (P5-04): one catalog per language in `messages/`, loaded when
 * the language is first used.
 * @module platform-admin
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import type platformEn from '../messages/en.json';

/** The platform admin's catalog. */
export type PlatformCatalog = typeof platformEn;

/** A key of the platform admin's catalog. */
export type PlatformMessageKey = keyof PlatformCatalog;

/**
 * Loads a language's catalog.
 *
 * @param locale - The language.
 * @returns Its messages.
 */
export async function loadPlatformCatalog(locale: SupportedLocale): Promise<PlatformCatalog> {
  const messages =
    locale === 'ar' ? await import('../messages/ar.json') : await import('../messages/en.json');
  return messages.default;
}
