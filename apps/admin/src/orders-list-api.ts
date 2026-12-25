/**
 * The orders list's read (Figma 14, 215; P4-06b): its query, the address's parameters and the
 * early reads (P5-01). Apart from the order's screens and actions (`orders-api.ts`), so the
 * first load, which starts this list early, carries only this one query.
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import { EARLY_READ_FRESH_MS } from './catalog-reads.ts';
import { requestGraphql, startGraphqlRequestEarly } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const STORE_ORDERS = parseGraphql(`
  query StoreOrders($storeId: ID!, $input: OrderListInput) {
    storeOrders(storeId: $storeId, input: $input) {
      items {
        id number createdAt customerName phone currency total paymentMethod paymentStatus status
        fulfillmentStatus
      }
      total page pageSize pageCount
      counts { all toConfirm unpaid unfulfilled cancelled }
    }
  }
`);

/** A page of the list (screen 14). */
export type OrderListRecord = ResultOf<typeof STORE_ORDERS>['storeOrders'];

/** An order in the list. */
export type OrderListRow = OrderListRecord['items'][number];

/** What the list asks for: tab, search, filters and page. */
export type OrderListInput = NonNullable<VariablesOf<typeof STORE_ORDERS>['input']>;

/**
 * The query key of a store's order list (every page and filter under it).
 *
 * @param storeId - The store.
 * @param input - The tab, search, filters and page, if one page.
 * @returns The key.
 */
export function buildOrderListQueryKey(storeId: string, input?: OrderListInput): unknown[] {
  return input ? ['storeOrders', storeId, input] : ['storeOrders', storeId];
}

/**
 * Reads a page of the store's orders (14).
 *
 * @param storeId - The store.
 * @param input - The tab, search, filters and page.
 * @returns The page with each tab's count.
 */
export async function requestStoreOrders(
  storeId: string,
  input: OrderListInput,
): Promise<OrderListRecord> {
  return (await requestGraphql(STORE_ORDERS, { storeId, input })).storeOrders;
}

/** The list's tabs (screen 14). */
export const ORDER_TABS = ['all', 'toConfirm', 'unpaid', 'unfulfilled', 'cancelled'] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

/** The ways to pay the list filters by. */
export const ORDER_PAYMENT_METHODS = ['cod', 'bank_transfer'] as const;

/** The list's parameters in the address (`?tab=unpaid&q=1042&payment=cod&page=2`). */
export interface OrderListSearch {
  readonly tab?: Exclude<OrderTab, 'all'>;
  readonly q?: string;
  readonly payment?: (typeof ORDER_PAYMENT_METHODS)[number];
  readonly page?: number;
}

/**
 * Reads the list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readOrderListSearch(search: Readonly<Record<string, unknown>>): OrderListSearch {
  const { tab, payment, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  // The router reads `?q=1042` as JSON: an order number typed into a link arrives as a number.
  const q = typeof search['q'] === 'number' ? String(search['q']) : search['q'];
  return {
    ...(typeof tab === 'string' && tab !== 'all' && (ORDER_TABS as readonly string[]).includes(tab)
      ? { tab: tab as Exclude<OrderTab, 'all'> }
      : {}),
    ...(typeof q === 'string' && q.trim() !== '' ? { q: q.trim().slice(0, 100) } : {}),
    ...(typeof payment === 'string' &&
    (ORDER_PAYMENT_METHODS as readonly string[]).includes(payment)
      ? { payment: payment as (typeof ORDER_PAYMENT_METHODS)[number] }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}

/** Orders on a page of the list (14). */
export const ORDERS_PAGE_SIZE = 25;

/**
 * The list query's input for the address's parameters: what the page and the early read both
 * send, so the early answer matches the page's request exactly (P5-01).
 *
 * @param search - The address's parameters.
 * @returns The tab, search, filter, page and page size.
 * @see readOrderListSearch - the parameters.
 */
export function buildOrderListInput(search: OrderListSearch): OrderListInput {
  return {
    tab: search.tab ?? 'all',
    ...(search.q ? { search: search.q } : {}),
    ...(search.payment ? { paymentMethod: search.payment } : {}),
    page: search.page ?? 1,
    pageSize: ORDERS_PAGE_SIZE,
  };
}

/**
 * A page of the orders list for the address's parameters.
 *
 * @param storeId - The store.
 * @param search - The address's parameters.
 * @returns The query's key and function.
 * @see requestStoreOrders - the request.
 */
export function buildOrderListQuery(
  storeId: string,
  search: OrderListSearch,
): {
  readonly queryKey: unknown[];
  readonly queryFn: () => Promise<OrderListRecord>;
  readonly staleTime: number;
} {
  const input = buildOrderListInput(search);
  return {
    staleTime: EARLY_READ_FRESH_MS,
    queryKey: buildOrderListQueryKey(storeId, input),
    queryFn: () => requestStoreOrders(storeId, input),
  };
}

/**
 * Starts the orders list's read as soon as its route is chosen: it travels while the page's
 * code and messages load, instead of after the page renders (P5-01).
 *
 * @param queryClient - The app's query client.
 * @param storeId - The store.
 * @param search - The address's parameters.
 * @returns Nothing; the page reads the result from the cache.
 * @see buildOrderListQuery - the list.
 */
export function startOrdersPageReads(
  queryClient: QueryClient,
  storeId: string,
  search: OrderListSearch,
): void {
  // A failure is left to the page, which asks again and shows it.
  queryClient.query(buildOrderListQuery(storeId, search)).catch(() => undefined);
}

/**
 * Sends the orders list's read from the early entry, before the app's code arrives (P5-01).
 * The page's request takes the answer when it matches exactly.
 *
 * @param storeId - The store.
 * @param search - The address's parameters.
 * @returns Nothing; the answer waits for the page.
 * @see startOrdersPageReads - the same read once the app runs.
 */
export function startOrdersPageReadsEarly(storeId: string, search: OrderListSearch): void {
  startGraphqlRequestEarly(STORE_ORDERS, { storeId, input: buildOrderListInput(search) });
}
