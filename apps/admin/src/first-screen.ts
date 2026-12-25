/**
 * The first screen's reads, messages and code, started from the early entry before the app's
 * code has downloaded (P4-01; the orders list P5-01): on a slow phone they travel alongside the first-load bundles
 * instead of after them. The app's own reads then use these answers when they match exactly
 * (`startGraphqlRequestEarly`); a screen not listed here loads as before.
 * Keep its imports light: the early entry waits for all of them.
 * @module admin
 */
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { startSessionReadEarly } from './auth.ts';
import { startProductsPageReadsEarly } from './catalog-reads.ts';
import { loadOrdersCatalog, loadProductCatalog } from './messages.ts';
import { readOrderListSearch, startOrdersPageReadsEarly } from './orders-list-api.ts';
import { startMyAccountsReadEarly } from './roles-api.ts';
import { readProductListSearch } from './search.ts';
import { startMyStoresReadEarly } from './setup-api.ts';

/** A store's id in a path. */
const STORE_ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

/** A first screen the early entry starts: its address, reads, messages and code. */
interface FirstScreen {
  /** The path, with the store's id as its first group. */
  readonly path: RegExp;
  /** Sends the page's own reads, from the store and the address's parameters. */
  readonly startReads: (storeId: string, search: Record<string, unknown>) => void;
  /** Loads the section's messages. */
  readonly loadCatalog: (locale: SupportedLocale) => Promise<unknown>;
  /** Loads the page's code. */
  readonly importPage: () => Promise<unknown>;
}

/** The screens with an early start: the products list (15, P4-01), the orders list (14, P5-01). */
const FIRST_SCREENS: readonly FirstScreen[] = [
  {
    path: new RegExp(`^/s/${STORE_ID}/products/?$`, 'u'),
    startReads: (storeId, search) => {
      startProductsPageReadsEarly(storeId, readProductListSearch(search));
    },
    loadCatalog: loadProductCatalog,
    importPage: () => import('./products-page.tsx'),
  },
  {
    path: new RegExp(`^/s/${STORE_ID}/orders/?$`, 'u'),
    startReads: (storeId, search) => {
      startOrdersPageReadsEarly(storeId, readOrderListSearch(search));
    },
    loadCatalog: loadOrdersCatalog,
    importPage: () => import('./orders-page.tsx'),
  },
];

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
 * @see startOrdersPageReadsEarly - the orders list's read.
 * @see startSessionReadEarly - the session check.
 */
export function startFirstScreenLoads(
  address: { readonly pathname: string; readonly search: string },
  locale: SupportedLocale,
): boolean {
  for (const screen of FIRST_SCREENS) {
    const storeId = screen.path.exec(address.pathname)?.[1];
    if (!storeId) continue;
    // What every signed-in screen checks first (`startSignedInReads`).
    startSessionReadEarly();
    startMyStoresReadEarly();
    startMyAccountsReadEarly();
    screen.startReads(storeId, readRouterSearch(address.search));
    screen.loadCatalog(locale).catch(() => undefined);
    screen.importPage().catch(() => undefined);
    return true;
  }
  return false;
}
