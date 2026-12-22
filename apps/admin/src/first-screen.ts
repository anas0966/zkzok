/**
 * The first screen's reads, messages and code, started from the early entry before the app's
 * code has downloaded (P4-01): on a slow phone they travel alongside the first-load bundles
 * instead of after them. The app's own reads then use these answers when they match exactly
 * (`startGraphqlRequestEarly`); a screen not listed here loads as before.
 * Keep its imports light: the early entry waits for all of them.
 * @module admin
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { startSessionReadEarly } from './auth.ts';
import { startProductsPageReadsEarly } from './catalog-reads.ts';
import { loadProductCatalog } from './messages.ts';
import { startMyAccountsReadEarly } from './roles-api.ts';
import { readProductListSearch } from './search.ts';
import { startMyStoresReadEarly } from './setup-api.ts';

/** `/s/<store>/products`: the products list (screen 15). */
const PRODUCTS_PATH =
  /^\/s\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/products\/?$/u;

/**
 * Reads the address's search parameters as the router does: each value parsed as JSON when it
 * is JSON (`page=2` is the number 2), else kept as text.
 *
 * @param query - The address's query string.
 * @returns The raw parameters.
 */
function readRouterSearch(query: string): Record<string, unknown> {
  const search: Record<string, unknown> = {};
  for (const [name, value] of new URLSearchParams(query)) {
    try {
      search[name] = JSON.parse(value);
    } catch {
      search[name] = value;
    }
  }
  return search;
}

/**
 * Starts the first screen's reads, section messages and page code, when the address is a
 * screen that has them. Failures are left to the app, which asks again.
 *
 * @param address - The page's path and query string.
 * @param address.pathname - The path.
 * @param address.search - The query string.
 * @param locale - The starting language.
 * @returns Whether the address matched a screen.
 * @see startProductsPageReadsEarly - the products list's reads.
 * @see startSessionReadEarly - the session check.
 */
export function startFirstScreenLoads(
  address: { readonly pathname: string; readonly search: string },
  locale: SupportedLocale,
): boolean {
  const products = PRODUCTS_PATH.exec(address.pathname);
  if (!products?.[1]) return false;
  // What every signed-in screen checks first (`startSignedInReads`).
  startSessionReadEarly();
  startMyStoresReadEarly();
  startMyAccountsReadEarly();
  startProductsPageReadsEarly(products[1], readProductListSearch(readRouterSearch(address.search)));
  loadProductCatalog(locale).catch(() => undefined);
  import('./products-page.tsx').catch(() => undefined);
  return true;
}
