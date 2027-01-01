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
