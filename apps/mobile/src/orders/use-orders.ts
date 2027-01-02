/**
 * The orders' reads and changes on the phone (P6-04), cached per store so the list, an order
 * and the home agree after a change.
 * @module mobile
 */
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type UseInfiniteQueryResult,
  type UseMutationResult,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import { requestPhoneGraphql } from '../api/graphql-client.ts';
import type { SwitcherStore } from '../stores/my-stores.ts';
import {
  FULFILLMENT_LOCATIONS,
  STORE_ORDER,
  STORE_ORDER_PAGE,
  type FulfillmentLocation,
  type OrderListTab,
  type OrderPage,
  type PhoneOrder,
} from './order-figures.ts';

/** Orders per page of the list. */
const PAGE_SIZE = 25;

/** Cache keys of the orders' reads, under the store. */
export const ORDER_KEYS = {
  /**
   * Everything about the store's orders.
   *
   * @param storeId - The store.
   * @returns The key.
   */
  store: (storeId: string) => ['orders', storeId] as const,
  /**
   * A tab of the list, searched.
   *
   * @param storeId - The store.
   * @param tab - The tab.
   * @param search - The search.
   * @returns The key.
   */
  list: (storeId: string, tab: OrderListTab, search: string) =>
    ['orders', storeId, 'list', tab, search] as const,
  /**
   * One order.
   *
   * @param storeId - The store.
   * @param orderId - The order.
   * @returns The key.
   */
  order: (storeId: string, orderId: string) => ['orders', storeId, 'order', orderId] as const,
  /**
   * Where an order can ship from.
   *
   * @param storeId - The store.
   * @param orderId - The order.
   * @returns The key.
   */
  locations: (storeId: string, orderId: string) =>
    ['orders', storeId, 'locations', orderId] as const,
};

/**
 * Reads a tab of the store's orders, a page at a time, newest first.
 *
 * @param store - The store.
 * @param tab - The tab.
 * @param search - Number, name, phone or email; empty for all.
 * @returns The query; `fetchNextPage` reads the next page.
 * @see listStoreOrders - the server's list.
 */
export function useOrderList(
  store: SwitcherStore,
  tab: OrderListTab,
  search: string,
): UseInfiniteQueryResult<InfiniteData<OrderPage>> {
  const { locale } = useI18n();
  return useInfiniteQuery({
    queryKey: ORDER_KEYS.list(store.id, tab, search),
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      (
        await requestPhoneGraphql(STORE_ORDER_PAGE, locale, {
          storeId: store.id,
          input: {
            tab,
            page: pageParam,
            pageSize: PAGE_SIZE,
            ...(search.trim() ? { search: search.trim() } : {}),
          },
        })
      ).storeOrders,
    getNextPageParam: (last, pages) => (pages.length < last.pageCount ? pages.length + 1 : null),
  });
}

/**
 * Reads one order.
 *
 * @param store - The store.
 * @param orderId - The order.
 * @returns The query.
 * @see findStoreOrder - the server's read.
 */
export function usePhoneOrder(store: SwitcherStore, orderId: string): UseQueryResult<PhoneOrder> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: ORDER_KEYS.order(store.id, orderId),
    queryFn: async () =>
      (await requestPhoneGraphql(STORE_ORDER, locale, { storeId: store.id, orderId })).storeOrder,
  });
}

/**
 * Reads where an order can ship from, when the fulfilment sheet opens.
 *
 * @param store - The store.
 * @param orderId - The order.
 * @param enabled - Whether to read now.
 * @returns The query.
 * @see listOrderFulfillmentLocations - the server's read.
 */
export function useFulfillmentLocations(
  store: SwitcherStore,
  orderId: string,
  enabled: boolean,
): UseQueryResult<readonly FulfillmentLocation[]> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: ORDER_KEYS.locations(store.id, orderId),
    enabled,
    staleTime: 0,
    queryFn: async () =>
      (await requestPhoneGraphql(FULFILLMENT_LOCATIONS, locale, { storeId: store.id, orderId }))
        .orderFulfillmentLocations,
  });
}

/**
 * Runs a change to an order, then reads the store's orders and home afresh, whether it worked
 * or not (a refusal often means the order changed meanwhile).
 *
 * @param store - The store.
 * @returns The mutation; pass it the request to run.
 */
export function usePhoneOrderChange(
  store: SwitcherStore,
): UseMutationResult<unknown, Error, () => Promise<unknown>> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ORDER_KEYS.store(store.id) }),
        queryClient.invalidateQueries({ queryKey: ['home', store.id] }),
      ]);
    },
  });
}
