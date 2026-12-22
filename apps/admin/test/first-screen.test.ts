/**
 * The early entry starts the products list's reads before the app loads (P4-01), and the
 * page's own reads use those answers instead of asking again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSession } from '../src/auth.ts';
import { buildProductListQuery, buildProductStoreQuery } from '../src/catalog-reads.ts';
import { startFirstScreenLoads } from '../src/first-screen.ts';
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
        data: { store: null, products: { items: [] }, myStores: [], myAccounts: [] },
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

  it('leaves other screens to the app', () => {
    const fetchSpy = answerEmptyCatalog();
    vi.stubGlobal('fetch', fetchSpy);
    for (const pathname of ['/stores', `/s/${STORE_ID}/products/new`, '/s/not-a-store/products']) {
      expect(startFirstScreenLoads({ pathname, search: '' }, 'ar')).toBe(false);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
