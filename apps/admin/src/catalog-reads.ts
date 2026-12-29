/**
 * The catalog reads a route starts before its page has loaded (P2-13): the store with the
 * person's access and a page of the products list. Small on purpose: the router imports it,
 * so it is part of the first load, and the rest of the catalog's operations stay in
 * `products-api.ts`.
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import { requestGraphql, startGraphqlRequestEarly } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import type { ProductListSearch } from './search.ts';

/**
 * How long a read stays fresh, in milliseconds: long enough for the page that mounts right
 * after its route started the read to use it instead of asking again, short enough that any
 * later visit asks the server (a background import changes the list without the cache
 * knowing). Changes made in the admin refresh the list explicitly.
 */
export const EARLY_READ_FRESH_MS = 2_000;

/** Store facts the product screens need: currency, markets, languages and permissions. */
const STORE_CONTEXT = parseGraphql(`
  query ProductStore($id: ID!) {
    store(id: $id) {
      id accountId country name address defaultCurrency defaultLanguage languages primaryMarket
      otherMarkets lockReason
      permissions { area level export }
    }
  }
`);

/** The store as the product screens read it. */
export type ProductStore = NonNullable<ResultOf<typeof STORE_CONTEXT>['store']>;

const PRODUCT_LIST = parseGraphql(`
  query ProductList($storeId: ID!, $query: ProductListQuery) {
    products(storeId: $storeId, query: $query) {
      total page pageSize currency variantTotal
      counts { all active draft archived }
      items {
        id title status publishAt productType vendor variantCount minPriceMinor maxPriceMinor sku
        cover { id alt url(width: 128) }
      }
    }
  }
`);

/** A page of the products list. */
export type ProductListPage = ResultOf<typeof PRODUCT_LIST>['products'];

/** A row of the products list. */
export type ProductListRow = ProductListPage['items'][number];

/** What the list asks for: tab, search, filters, page. */
export type ProductListQuery = NonNullable<VariablesOf<typeof PRODUCT_LIST>['query']>;

/**
 * Reads the store facts the product screens need.
 *
 * @param storeId - The store.
 * @returns The store, or `null` when it is not the person's.
 */
export async function fetchProductStore(storeId: string): Promise<ProductStore | null> {
  return (await requestGraphql(STORE_CONTEXT, { id: storeId })).store;
}

/**
 * Reads a page of the products list.
 *
 * @param storeId - The store.
 * @param query - Tab, search, filters and page.
 * @returns The page with its counts.
 */
export async function fetchProductList(
  storeId: string,
  query: ProductListQuery,
): Promise<ProductListPage> {
  return (await requestGraphql(PRODUCT_LIST, { storeId, query })).products;
}

/**
 * Builds a query key of the product screens. Every key of a store's catalog starts with
 * `['products', storeId]`, so one invalidation refreshes lists, facets and products together.
 *
 * @param storeId - The store.
 * @param parts - What is cached: `'store'`, `'facets'`, `'list', search`, `'product', id`.
 * @returns The key.
 */
export function buildProductQueryKey(storeId: string, ...parts: readonly unknown[]): unknown[] {
  return ['products', storeId, ...parts];
}

/**
 * The store with the person's `products` access, as every catalog screen reads it.
 *
 * @param storeId - The store.
 * @returns The query's key and function.
 * @see fetchProductStore - the request.
 */
export function buildProductStoreQuery(storeId: string): {
  readonly queryKey: unknown[];
  readonly queryFn: () => Promise<ProductStore | null>;
  readonly staleTime: number;
} {
  return {
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
    staleTime: EARLY_READ_FRESH_MS,
  };
}

/**
 * A page of the products list for the address's parameters.
 *
 * @param storeId - The store.
 * @param search - Tab, search, filters and page, as the address holds them.
 * @returns The query's key and function.
 * @see fetchProductList - the request.
 */
export function buildProductListQuery(
  storeId: string,
  search: ProductListSearch,
): {
  readonly queryKey: unknown[];
  readonly queryFn: () => Promise<ProductListPage>;
  readonly staleTime: number;
} {
  return {
    staleTime: EARLY_READ_FRESH_MS,
    queryKey: buildProductQueryKey(storeId, 'list', search),
    queryFn: () => fetchProductList(storeId, buildProductListVariables(search)),
  };
}

/**
 * Turns the address's parameters into the list's query, defaults filled in.
 *
 * @param search - Tab, search, filters and page, as the address holds them.
 * @returns The `query` variable of the list.
 * @see buildProductListQuery - the cached read.
 * @see startProductsPageReadsEarly - the same read, from the early entry.
 */
function buildProductListVariables(search: ProductListSearch): ProductListQuery {
  return {
    status: search.tab ?? 'all',
    search: search.q ?? null,
    vendor: search.vendor ?? null,
    productType: search.type ?? null,
    page: search.page ?? 1,
    pageSize: search.size ?? 25,
  };
}

/**
 * Sends the products page's reads from the early entry, before the app's code has loaded
 * (P4-01); the page's own reads then use these answers (`startGraphqlRequestEarly`).
 *
 * @param storeId - The store.
 * @param search - The address's parameters.
 * @returns Nothing; the answers wait for the page.
 * @see startProductsPageReads - the same reads once the app runs.
 */
export function startProductsPageReadsEarly(storeId: string, search: ProductListSearch): void {
  startGraphqlRequestEarly(STORE_CONTEXT, { id: storeId });
  startGraphqlRequestEarly(PRODUCT_LIST, { storeId, query: buildProductListVariables(search) });
}

/**
 * Starts the products page's reads, the store and the list, as soon as its route is chosen:
 * they travel while the page's code and messages load, instead of after it renders.
 *
 * @param queryClient - The app's query client.
 * @param storeId - The store.
 * @param search - The address's parameters.
 * @returns Nothing; the page reads the results from the cache.
 * @see buildProductListQuery - the list.
 */
export function startProductsPageReads(
  queryClient: QueryClient,
  storeId: string,
  search: ProductListSearch,
): void {
  // A failure is left to the page, which asks again and shows it.
  queryClient.query(buildProductStoreQuery(storeId)).catch(() => undefined);
  queryClient.query(buildProductListQuery(storeId, search)).catch(() => undefined);
}
