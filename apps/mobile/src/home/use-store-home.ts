/**
 * The home's reads (P6-03), each asked only when the person's role lets them see it, so a
 * missing permission hides a part instead of failing the screen.
 * @module mobile
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import { requestPhoneGraphql } from '../api/graphql-client.ts';
import { canReachStoreArea, type SwitcherStore } from '../stores/my-stores.ts';
import {
  STORE_LOW_STOCK,
  STORE_ORDER_WORK,
  STORE_SALES,
  readPhoneTimeZone,
  type HomePeriod,
  type LowStock,
  type OrderWork,
  type SalesFigure,
} from './home-figures.ts';

/** Cache keys of the home's reads, under the store. */
export const HOME_KEYS = {
  /**
   * The sales of a period.
   *
   * @param storeId - The store.
   * @param period - The period.
   * @returns The key.
   */
  sales: (storeId: string, period: HomePeriod) => ['home', storeId, 'sales', period] as const,
  /**
   * The orders that wait.
   *
   * @param storeId - The store.
   * @returns The key.
   */
  orders: (storeId: string) => ['home', storeId, 'orders'] as const,
  /**
   * The low stock.
   *
   * @param storeId - The store.
   * @returns The key.
   */
  stock: (storeId: string) => ['home', storeId, 'stock'] as const,
};

/**
 * Reads the store's sales for a period, in the phone's time zone (orders: view).
 *
 * @param store - The store.
 * @param period - The period chosen.
 * @returns The query; idle without the permission.
 * @see readStoreSales - the server's read.
 */
export function useStoreSales(
  store: SwitcherStore,
  period: HomePeriod,
): UseQueryResult<readonly SalesFigure[]> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: HOME_KEYS.sales(store.id, period),
    enabled: canReachStoreArea(store, 'orders'),
    queryFn: async () =>
      (
        await requestPhoneGraphql(STORE_SALES, locale, {
          storeId: store.id,
          period,
          timeZone: readPhoneTimeZone(),
        })
      ).storeSales,
  });
}

/**
 * Reads the orders and returns that wait, and the latest orders (orders: view).
 *
 * @param store - The store.
 * @returns The query; idle without the permission.
 */
export function useStoreOrderWork(store: SwitcherStore): UseQueryResult<OrderWork> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: HOME_KEYS.orders(store.id),
    enabled: canReachStoreArea(store, 'orders'),
    queryFn: () => requestPhoneGraphql(STORE_ORDER_WORK, locale, { storeId: store.id }),
  });
}

/**
 * Reads the store's low stock (products: view).
 *
 * @param store - The store.
 * @returns The query; idle without the permission.
 * @see countStoreLowStock - the server's read.
 */
export function useStoreLowStock(store: SwitcherStore): UseQueryResult<LowStock> {
  const { locale } = useI18n();
  return useQuery({
    queryKey: HOME_KEYS.stock(store.id),
    enabled: canReachStoreArea(store, 'products'),
    queryFn: async () =>
      (await requestPhoneGraphql(STORE_LOW_STOCK, locale, { storeId: store.id })).storeLowStock,
  });
}
