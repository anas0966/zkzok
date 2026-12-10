/**
 * The starting language and its messages, requested as early as the page allows (P1-11).
 * `main.tsx` imports this module first, so the request leaves while the rest of the app's
 * code is still being evaluated instead of after it.
 * @module admin
 */
import { parseAcceptLanguage, resolveLocale } from '@zkzok/i18n';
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
