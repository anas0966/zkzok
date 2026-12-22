/**
 * The starting language and its messages, requested as early as the page allows (P1-11).
 * The build makes this module its own small entry, run from the top of the page before the
 * app's code has downloaded (P3-01, `createEarlyCatalogEntryPlugin`); `main.tsx` then reads
 * the same promise. Keep its imports light: all of them load before the request leaves.
 * @module admin
 */
import { parseAcceptLanguage, resolveLocale } from '@zkzok/i18n/locales';
import { startFirstScreenLoads } from './first-screen.ts';
import { loadAdminCatalog } from './messages.ts';

/** The language from `?locale=`, else the browser's, else Arabic (ADR-0005). */
export const INITIAL_LOCALE = resolveLocale(
  (() => {
    const requested = new URLSearchParams(location.search).get('locale');
    return requested ? [requested] : parseAcceptLanguage(navigator.languages.join(','));
  })(),
);

/** That language's catalog, already on its way. */
export const INITIAL_CATALOG = loadAdminCatalog(INITIAL_LOCALE);

// The first screen's reads and code leave now too, not after the app's code (P4-01).
startFirstScreenLoads(location, INITIAL_LOCALE);
