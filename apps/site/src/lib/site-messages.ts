/**
 * The platform site's messages (P5-13): one catalog per language in `messages/`, both read
 * at build time (no text is parsed in the browser).
 * @module site
 */
import arMessages from '../../messages/ar.json';
import enMessages from '../../messages/en.json';
import type { SiteLocale } from './site-routes.ts';

/** The site's catalog. */
export type SiteCatalog = typeof enMessages;

/** A key of the site's catalog. */
export type SiteMessageKey = keyof SiteCatalog;

/** Both catalogs, with the same keys (checked by a test). */
export const SITE_CATALOGS: Readonly<Record<SiteLocale, SiteCatalog>> = {
  ar: arMessages,
  en: enMessages,
};

/**
 * Tells whether the site has a message, for the parts a page has only sometimes (a split's
 * link, a row's value, a quote). Both catalogs have the same keys, so English answers.
 *
 * @param key - A message key built from a page's parts.
 * @returns True when the catalogs have it.
 */
export function hasSiteMessage(key: string): key is SiteMessageKey {
  return Object.hasOwn(SITE_CATALOGS.en, key);
}
