// The storefront's internal routes (docs/tasks/P3-03-public-store-reads.md): the token, the
// not-found answer for anything not public, validation, no caching, and the reads called
// with the request's path and query.
import { OnlineStoreError } from '@zkzok/core/online-store';
import { describe, expect, it, vi } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';
import { isStorefrontTokenValid, type OnlineStoreReads } from '../src/storefront-routes.ts';

const TOKEN = 'test-only-storefront-token-of-32-characters';
const STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf66';
const config = readApiConfig({
  DATABASE_URL: 'postgres://zkzok_app:x@127.0.0.1:5432/zkzok',
  REDIS_URL: 'redis://127.0.0.1:6379',
  LOG_LEVEL: 'silent',
  APP_URL: 'http://127.0.0.1:4320',
  AUTH_SECRET: 'test-only-secret-with-at-least-32-characters',
  SMTP_URL: 'smtp://127.0.0.1:1025',
  STOREFRONT_API_TOKEN: TOKEN,
});

/**
 * Builds the server with fake reads: the store exists, the product `shirt` does, nothing else.
 *
 * @returns The server and the fakes.
 */
function buildStorefrontServer() {
  const reads = {
    readOnlineStore: vi.fn((storeId: string) =>
      Promise.resolve(storeId === STORE ? { id: STORE, name: 'Urban Threads' } : null),
    ),
    listOnlineStoreProducts: vi.fn(() => Promise.resolve({ items: [], total: 0 })),
    findOnlineStoreProduct: vi.fn((_storeId: string, handle: string) =>
      Promise.resolve(handle === 'shirt' ? { handle } : null),
    ),
    listOnlineStoreCollections: vi.fn(() => Promise.resolve([])),
    findOnlineStoreCollection: vi.fn(() =>
      Promise.reject(new OnlineStoreError('VALIDATION', 'pageSize')),
    ),
    findOnlineStoreContentPage: vi.fn((_storeId: string, handle: string) =>
      Promise.resolve(handle === 'about' ? { page: { handle }, preview: false } : null),
    ),
    resolveStoreRedirect: vi.fn((_storeId: string, path: string) =>
      Promise.resolve(path === '/old' ? { location: '/new' } : null),
    ),
    listSitemapEntries: vi.fn((_storeId: string, kind: string) =>
      Promise.resolve(
        kind === 'products'
          ? { entries: [{ path: '/products/shirt', updatedAt: new Date(0) }], productPages: 1 }
          : null,
      ),
    ),
    requestStoreAccess: vi.fn((_storeId: string, password: string) =>
      Promise.resolve(
        password === 'open-sesame' ? { token: 'v1.access', expiresAt: new Date(0) } : null,
      ),
    ),
  };
  const attempts = new Map<string, number>();
  const consumeRateLimit = vi.fn((key: string) => {
    const count = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, count);
    return Promise.resolve(
      count > 2 ? { allowed: false, retryAfter: 60 } : { allowed: true, retryAfter: null },
    );
  });
  const app = buildServer({
    config,
    probes: {},
    storefront: { token: TOKEN, reads: reads as unknown as OnlineStoreReads, consumeRateLimit },
  });
  return { app, reads, consumeRateLimit };
}

const authorized = { authorization: `Bearer ${TOKEN}` };

describe('the storefront routes', () => {
  it('refuses a request without the token, or with another, before any read', async () => {
    const { app, reads } = buildStorefrontServer();
    for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: TOKEN }]) {
      const response = await app.inject({ url: `/storefront/v1/stores/${STORE}`, headers });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: { code: 'unauthorized' } });
    }
    expect(reads.readOnlineStore).not.toHaveBeenCalled();
    await app.close();
  });

  it('answers the reads, with the path and query, never cached', async () => {
    const { app, reads } = buildStorefrontServer();
    const store = await app.inject({
      url: `/storefront/v1/stores/${STORE}?locale=en&market=SA`,
      headers: authorized,
    });
    expect(store.statusCode).toBe(200);
    expect(store.json()).toEqual({ id: STORE, name: 'Urban Threads' });
    expect(store.headers['cache-control']).toBe('no-store');
    expect(reads.readOnlineStore).toHaveBeenCalledWith(STORE, { locale: 'en', market: 'SA' });

    const product = await app.inject({
      url: `/storefront/v1/stores/${STORE}/products/shirt?locale=ar`,
      headers: authorized,
    });
    expect(product.json()).toEqual({ handle: 'shirt' });
    expect(reads.findOnlineStoreProduct).toHaveBeenCalledWith(STORE, 'shirt', { locale: 'ar' });

    // A content page (P3-06b), with the preview token passed on for the read to check.
    const page = await app.inject({
      url: `/storefront/v1/stores/${STORE}/pages/about?locale=en&preview=v1.x`,
      headers: authorized,
    });
    expect(page.json()).toEqual({ page: { handle: 'about' }, preview: false });
    expect(reads.findOnlineStoreContentPage).toHaveBeenCalledWith(STORE, 'about', {
      locale: 'en',
      preview: 'v1.x',
    });
    const missing = await app.inject({
      url: `/storefront/v1/stores/${STORE}/pages/hidden`,
      headers: authorized,
    });
    expect(missing.statusCode).toBe(404);

    const list = await app.inject({
      url: `/storefront/v1/stores/${STORE}/products?q=قميص&page=2`,
      headers: authorized,
    });
    expect(list.statusCode).toBe(200);
    expect(reads.listOnlineStoreProducts).toHaveBeenCalledWith(STORE, { q: 'قميص', page: '2' });
    // Collection filters arrive as sent, a repeated parameter as a list (P3-05b).
    await app.inject({
      url: `/storefront/v1/stores/${STORE}/products?filter.type=a&filter.type=b&filter.option.${encodeURIComponent('المقاس')}=M`,
      headers: authorized,
    });
    expect(reads.listOnlineStoreProducts).toHaveBeenLastCalledWith(STORE, {
      'filter.type': ['a', 'b'],
      'filter.option.المقاس': 'M',
    });
    const collections = await app.inject({
      url: `/storefront/v1/stores/${STORE}/collections`,
      headers: authorized,
    });
    expect(collections.json()).toEqual([]);
    await app.close();
  });

  it('answers 404 for anything not public, and 400 naming a malformed field', async () => {
    const { app } = buildStorefrontServer();
    const missing = await app.inject({
      url: `/storefront/v1/stores/${STORE}/products/draft`,
      headers: authorized,
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: { code: 'not_found' } });
    const otherStore = await app.inject({
      url: '/storefront/v1/stores/01a28069-0000-7000-8000-000000000000',
      headers: authorized,
    });
    expect(otherStore.statusCode).toBe(404);
    const malformed = await app.inject({
      url: `/storefront/v1/stores/${STORE}/collections/new?pageSize=500`,
      headers: authorized,
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: { code: 'validation', field: 'pageSize' } });
    await app.close();
  });

  it('serves no storefront route without a token in the configuration', async () => {
    const app = buildServer({ config: { ...config, STOREFRONT_API_TOKEN: undefined }, probes: {} });
    const response = await app.inject({
      url: `/storefront/v1/stores/${STORE}`,
      headers: authorized,
    });
    expect(response.statusCode).toBe(404);
    await app.close();
  });
});

describe('isStorefrontTokenValid', () => {
  it('accepts only the bearer token', () => {
    expect(isStorefrontTokenValid(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(isStorefrontTokenValid(undefined, TOKEN)).toBe(false);
    expect(isStorefrontTokenValid(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(isStorefrontTokenValid(`bearer ${TOKEN}`, TOKEN)).toBe(false);
  });

  it('lists a sitemap file’s addresses, refusing an unknown kind (P3-09)', async () => {
    const { app, reads } = buildStorefrontServer();
    const products = await app.inject({
      url: `/storefront/v1/stores/${STORE}/sitemap?kind=products&page=2`,
      headers: authorized,
    });
    expect(products.json()).toEqual({
      entries: [{ path: '/products/shirt', updatedAt: '1970-01-01T00:00:00.000Z' }],
      productPages: 1,
    });
    expect(reads.listSitemapEntries).toHaveBeenCalledWith(STORE, 'products', 2);
    const locked = await app.inject({
      url: `/storefront/v1/stores/${STORE}/sitemap?kind=pages`,
      headers: authorized,
    });
    expect(locked.statusCode).toBe(404);
    const unknown = await app.inject({
      url: `/storefront/v1/stores/${STORE}/sitemap?kind=secrets`,
      headers: authorized,
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('resolves redirects, and lets visitors in with the password, a few tries at a time', async () => {
    const { app, reads } = buildStorefrontServer();
    const resolved = await app.inject({
      method: 'POST',
      url: `/storefront/v1/stores/${STORE}/redirects/resolve`,
      headers: authorized,
      payload: { path: '/old' },
    });
    expect(resolved.json()).toEqual({ location: '/new' });
    expect(reads.resolveStoreRedirect).toHaveBeenCalledWith(STORE, '/old');
    const missing = await app.inject({
      method: 'POST',
      url: `/storefront/v1/stores/${STORE}/redirects/resolve`,
      headers: authorized,
      payload: { path: '/nothing' },
    });
    expect(missing.statusCode).toBe(404);

    const enter = (password: string) =>
      app.inject({
        method: 'POST',
        url: `/storefront/v1/stores/${STORE}/access`,
        headers: authorized,
        payload: { password, client: '94.249.1.1' },
      });
    const wrong = await enter('guess');
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json()).toEqual({ error: { code: 'wrong_password' } });
    expect((await enter('open-sesame')).json()).toMatchObject({ token: 'v1.access' });
    const limited = await enter('open-sesame');
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('60');
    const malformed = await app.inject({
      method: 'POST',
      url: `/storefront/v1/stores/${STORE}/access`,
      headers: authorized,
      payload: { password: 7 },
    });
    expect(malformed.statusCode).toBe(400);
    await app.close();
  });
});
