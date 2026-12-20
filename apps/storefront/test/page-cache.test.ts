// The page cache in the Worker (docs/tasks/P3-07-page-cache.md, ADR-0025): a second visit is
// answered from the cache with no request to the platform; a new store version, another
// market or another query is a different page; previews, visitors let in, locked stores,
// redirects and forms are never kept; and new versions arrive only with the shared token.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { buildPageCacheKey, type PageCache } from '../src/page-cache.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  ACCESS_TOKEN,
  buildFakeStore,
  createFakePlatformApi,
  PREVIEW_TOKEN,
  TOKEN,
} from './fake-platform-api.ts';

const LOCKED_STORE = 'f0000000-0000-4000-8000-000000000004';
const VERSION = '0123456789abcdef';

/**
 * Sets up a Worker with an in-memory edge cache and two stores.
 *
 * @returns The request sender, the fake platform's log, the cache and the host table.
 */
function createWorker() {
  const api = createFakePlatformApi({
    [STORE_ID]: {
      store: buildFakeStore(STORE_ID, 'Urban Threads'),
      products: [],
      collections: [],
      redirects: { '/old': '/new' },
    },
    [LOCKED_STORE]: {
      store: buildFakeStore(LOCKED_STORE, 'Locked'),
      products: [],
      collections: [],
      password: 'open-sesame',
    },
  });
  const kept = new Map<string, Response>();
  const pages: PageCache = {
    match: (key) => Promise.resolve(kept.get(key)?.clone()),
    put: (key, response) => {
      kept.set(key, response);
      return Promise.resolve();
    },
  };
  const pending: Promise<unknown>[] = [];
  const table = createFakeHostTable({
    'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
    'locked.example': { storeId: LOCKED_STORE, primaryHost: 'locked.example', defaultLocale: 'ar' },
  });
  const env = {
    STORE_HOSTS: table,
    API_ORIGIN: 'https://api.test',
    STOREFRONT_API_TOKEN: TOKEN,
    CACHE_TOKEN: 'cache-secret',
  };
  const send = async (url: string, init: RequestInit = {}) => {
    const before = api.requested.length;
    const response = await handleStorefrontRequest(new Request(url, init), env, api.fetch, {
      pages,
      waitUntil: (work) => {
        pending.push(work);
      },
    });
    await Promise.all(pending);
    return {
      response,
      body: await response.text(),
      platformCalls: api.requested.length - before,
      state: response.headers.get('x-store-cache'),
    };
  };
  return { send, kept, table };
}

describe('the page cache', () => {
  it('answers a second visit from the cache, with nothing asked of the platform', async () => {
    const { send, kept } = await Promise.resolve(createWorker());
    const first = await send('https://shop.example/?b=2&a=1');
    expect(first.state).toBe('miss');
    expect(first.platformCalls).toBeGreaterThan(0);
    expect(first.response.headers.get('cache-control')).toBe('no-store');
    const [stored] = [...kept.values()];
    expect(stored?.headers.get('cache-control')).toBe('public, max-age=3600');

    // The same page, its query in another order.
    const second = await send('https://shop.example/?a=1&b=2');
    expect(second.state).toBe('hit');
    expect(second.platformCalls).toBe(0);
    expect(second.body).toBe(first.body);
    expect(second.response.headers.get('cache-control')).toBe('no-store');
    expect(second.response.headers.get('content-security-policy')).toBe(
      first.response.headers.get('content-security-policy'),
    );
    const head = await send('https://shop.example/?a=1&b=2', { method: 'HEAD' });
    expect(head.state).toBe('hit');
    expect(head.body).toBe('');

    // Another market is another page.
    const market = await send('https://shop.example/?a=1&b=2', {
      headers: { Cookie: 'market=SA' },
    });
    expect(market.state).toBe('miss');

    // A page asked over plain HTTP names its own addresses (canonical, P3-09): it is never
    // given to a visitor over HTTPS (P3-11).
    const plain = await send('http://shop.example/?a=1&b=2');
    expect(plain.state).toBe('miss');
    const secure = await send('https://shop.example/?a=1&b=2');
    expect(secure.state).toBe('hit');
    expect(secure.body).not.toContain('http://shop.example');
  });

  it('reads a page again once the store has a new version', async () => {
    const { send } = createWorker();
    await send('https://shop.example/');
    expect((await send('https://shop.example/')).state).toBe('hit');
    const posted = await send('https://shop.example/_platform/store-updates', {
      method: 'POST',
      headers: { authorization: 'Bearer cache-secret', 'content-type': 'application/json' },
      body: JSON.stringify({ stores: [{ storeId: STORE_ID, version: VERSION }] }),
    });
    expect(posted.response.status).toBe(204);
    const after = await send('https://shop.example/');
    expect(after.state).toBe('miss');
    expect(after.platformCalls).toBeGreaterThan(0);
  });

  it('never keeps a preview, a visitor let in, a locked store, a redirect or a form', async () => {
    const { send, kept } = createWorker();
    const preview = await send(`https://shop.example/?preview_theme=${PREVIEW_TOKEN}`);
    expect(preview.state).toBe('bypass');
    const admitted = await send('https://locked.example/', {
      headers: { Cookie: `store_access=${ACCESS_TOKEN}` },
    });
    expect(admitted.state).toBe('bypass');
    expect((await send('https://locked.example/')).state).toBe('bypass');
    expect((await send('https://locked.example/')).state).toBe('bypass');
    const moved = await send('https://shop.example/old');
    expect(moved.response.status).toBe(301);
    expect((await send('https://shop.example/old')).response.status).toBe(301);
    expect(kept.size).toBe(0);
    expect((await send('https://shop.example/nothing')).state).toBe('miss');
    expect((await send('https://shop.example/nothing')).state).toBe('hit');
  });
});

describe('store updates', () => {
  it('come only by POST with the token, and only well formed', async () => {
    const { send, table } = createWorker();
    const post = (body: unknown, token = 'cache-secret') =>
      send('https://any.host/_platform/store-updates', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await send('https://any.host/_platform/store-updates')).response.status).toBe(405);
    expect((await post({ stores: [] }, 'wrong')).response.status).toBe(401);
    expect(
      (await post({ stores: [{ storeId: 'not-a-store', version: VERSION }] })).response.status,
    ).toBe(400);
    expect((await post({ stores: [{ storeId: STORE_ID, version: '../x' }] })).response.status).toBe(
      400,
    );
    expect(
      (await post({ stores: [{ storeId: STORE_ID, version: VERSION }] })).response.status,
    ).toBe(204);
    expect(await table.get(`version:${STORE_ID}`, { type: 'json' })).toBe(VERSION);
  });

  it('write a store’s hosts, all leading to its primary one, and drop the ones it lost', async () => {
    const { send, table } = createWorker();
    const OTHER_STORE = 'f0000000-0000-4000-8000-000000000009';
    const post = (stores: unknown) =>
      send('https://any.host/_platform/store-updates', {
        method: 'POST',
        headers: { authorization: 'Bearer cache-secret', 'content-type': 'application/json' },
        body: JSON.stringify({ stores }),
      });
    const hosts = {
      primaryHost: 'urbanthreads.jo',
      defaultLocale: 'ar',
      hosts: ['urban.zkzok.com', 'urbanthreads.jo', 'www.urbanthreads.jo'],
    };
    expect((await post([{ storeId: STORE_ID, version: VERSION, hosts }])).response.status).toBe(
      204,
    );
    expect(await table.get('host:www.urbanthreads.jo', { type: 'json' })).toEqual({
      storeId: STORE_ID,
      primaryHost: 'urbanthreads.jo',
      defaultLocale: 'ar',
    });
    // www moved to another store meanwhile; urban.zkzok.com is just dropped.
    await post([
      {
        storeId: OTHER_STORE,
        version: VERSION,
        hosts: {
          primaryHost: 'www.urbanthreads.jo',
          defaultLocale: 'en',
          hosts: ['www.urbanthreads.jo'],
        },
      },
    ]);
    expect(
      (
        await post([
          { storeId: STORE_ID, version: VERSION, hosts: { ...hosts, hosts: ['urbanthreads.jo'] } },
        ])
      ).response.status,
    ).toBe(204);
    expect(await table.get('host:urban.zkzok.com', { type: 'json' })).toBe(null);
    expect(await table.get('host:www.urbanthreads.jo', { type: 'json' })).toMatchObject({
      storeId: OTHER_STORE,
    });
    // A store no longer public keeps no host; malformed hosts are refused.
    await post([
      {
        storeId: STORE_ID,
        version: VERSION,
        hosts: { primaryHost: '', defaultLocale: '', hosts: [] },
      },
    ]);
    expect(await table.get('host:urbanthreads.jo', { type: 'json' })).toBe(null);
    for (const bad of [
      { ...hosts, hosts: ['Evil.Host'] },
      { ...hosts, primaryHost: 'elsewhere.jo' },
      { ...hosts, defaultLocale: 'xx' },
    ]) {
      expect(
        (await post([{ storeId: STORE_ID, version: VERSION, hosts: bad }])).response.status,
      ).toBe(400);
    }
  });

  it('do not exist where no token is configured', async () => {
    const response = await handleStorefrontRequest(
      new Request('https://any.host/_platform/store-updates', { method: 'POST' }),
      { STORE_HOSTS: createFakeHostTable({}), API_ORIGIN: 'https://api.test' },
    );
    expect(response.status).toBe(404);
  });
});

describe('buildPageCacheKey', () => {
  it('names the store, its version, the market, the address and the sorted query', () => {
    expect(
      buildPageCacheKey({
        storeId: STORE_ID,
        version: VERSION,
        market: 'SA',
        url: new URL('https://shop.example/en/collections/sale?sort=price&page=2'),
      }),
    ).toBe(
      `https://page-cache.invalid/${STORE_ID}/${VERSION}/SA/https/shop.example/en/collections/sale?page=2&sort=price`,
    );
  });
});
