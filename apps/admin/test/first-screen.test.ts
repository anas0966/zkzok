/**
 * The early entry starts the products list's (P4-01) and the orders list's (P5-01) reads
 * before the app loads, and the page's own reads use those answers instead of asking again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSession } from '../src/auth.ts';
import { buildProductListQuery, buildProductStoreQuery } from '../src/catalog-reads.ts';
import { startFirstScreenLoads } from '../src/first-screen.ts';
import {
  ORDERS_PAGE_SIZE,
  buildOrderListInput,
  buildOrderListQuery,
  readOrderListSearch,
} from '../src/orders-list-api.ts';
import { fetchMyAccounts } from '../src/roles-api.ts';
import { readProductListSearch } from '../src/search.ts';
import { fetchMyStores } from '../src/setup-api.ts';

const STORE_ID = '01a29ae5-e062-7c71-b180-9acb5c83dcdb';

/**
 * Builds a fake `fetch` that answers every GraphQL request with an empty store and list.
 *
 * @returns The fake.
 */
function answerEmptyCatalog() {
  return vi.fn(() =>
    Promise.resolve(
      Response.json({
        // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
        data: {
          store: null,
          products: { items: [] },
          storeOrders: { items: [], total: 0 },
          myStores: [],
          myAccounts: [],
        },
        user: { id: 'u1', name: 'Rana', email: 'rana@example.com', twoFactorEnabled: false },
      }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('startFirstScreenLoads', () => {
  it('sends the products list reads that the page then uses', async () => {
    const fetchSpy = answerEmptyCatalog();
    vi.stubGlobal('fetch', fetchSpy);
    expect(
      startFirstScreenLoads(
        { pathname: `/s/${STORE_ID}/products`, search: '?page=2&q=linen&tab=draft' },
        'ar',
      ),
    ).toBe(true);
    // The session, the person's stores and accounts, the store and the list.
    expect(fetchSpy).toHaveBeenCalledTimes(5);
    // What the router hands the route: `page` parsed as a number.
    const search = readProductListSearch({ page: 2, q: 'linen', tab: 'draft' });
    await buildProductStoreQuery(STORE_ID).queryFn();
    await buildProductListQuery(STORE_ID, search).queryFn();
    await expect(fetchSession()).resolves.toMatchObject({ id: 'u1' });
    await fetchMyStores();
    await fetchMyAccounts();
    expect(fetchSpy).toHaveBeenCalledTimes(5);
  });

  it('sends the orders list read that the page then uses (P5-01)', async () => {
    const fetchSpy = answerEmptyCatalog();
    vi.stubGlobal('fetch', fetchSpy);
    expect(
      startFirstScreenLoads(
        { pathname: `/s/${STORE_ID}/orders`, search: '?page=3&q=1042&tab=unpaid&payment=cod' },
        'ar',
      ),
    ).toBe(true);
    // The session, the person's stores and accounts, and the list.
    expect(fetchSpy).toHaveBeenCalledTimes(4);
    // What the router hands the route: `page` and an order number parsed as numbers.
    const search = readOrderListSearch({ page: 3, q: 1042, tab: 'unpaid', payment: 'cod' });
    expect(search.q).toBe('1042');
    await buildOrderListQuery(STORE_ID, search).queryFn();
    await fetchSession();
    await fetchMyStores();
    await fetchMyAccounts();
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('builds the orders list input from the address as the page did', () => {
    expect(buildOrderListInput({})).toEqual({ tab: 'all', page: 1, pageSize: ORDERS_PAGE_SIZE });
    expect(buildOrderListInput({ tab: 'unpaid', q: '1042', payment: 'cod', page: 2 })).toEqual({
      tab: 'unpaid',
      search: '1042',
      paymentMethod: 'cod',
      page: 2,
      pageSize: ORDERS_PAGE_SIZE,
    });
  });

  it('leaves other screens to the app', () => {
    const fetchSpy = answerEmptyCatalog();
    vi.stubGlobal('fetch', fetchSpy);
    for (const pathname of [
      '/stores',
      `/s/${STORE_ID}/products/new`,
      '/s/not-a-store/products',
      `/s/${STORE_ID}/orders/returns`,
      `/s/${STORE_ID}/orders/${STORE_ID}`,
    ]) {
      expect(startFirstScreenLoads({ pathname, search: '' }, 'ar')).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
