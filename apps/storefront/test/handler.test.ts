import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';

const ENGLISH_STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf67';
const HIDDEN_STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf68';
const BROKEN_STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf69';
const TOKEN = 'test-only-storefront-token-of-32-characters';

const table = createFakeHostTable({
  'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  'www.shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  'english.example': {
    storeId: ENGLISH_STORE,
    primaryHost: 'english.example',
    defaultLocale: 'en',
  },
  'hidden.example': { storeId: HIDDEN_STORE, primaryHost: 'hidden.example', defaultLocale: 'ar' },
  'broken.example': { storeId: BROKEN_STORE, primaryHost: 'broken.example', defaultLocale: 'en' },
});
const env = {
  STORE_HOSTS: table,
  IMAGE_ORIGINS: 'https://images.example',
  API_ORIGIN: 'https://api.test/',
  STOREFRONT_API_TOKEN: TOKEN,
};

/** The API's answers by store; it checks the token like the real one. */
const API_STORES: Record<string, unknown> = {
  [STORE_ID]: { id: STORE_ID, name: 'متجر <b>الأناقة</b>', locale: 'ar' },
  [ENGLISH_STORE]: { id: ENGLISH_STORE, name: 'Urban Threads', locale: 'en' },
};
const requested: string[] = [];

/**
 * A fake of the platform API's store route.
 *
 * @param input - The URL.
 * @param init - Headers.
 * @returns The answer.
 */
function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  requested.push(url);
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${TOKEN}`) {
    return Promise.resolve(new Response(null, { status: 401 }));
  }
  const id = url.split('/').pop() ?? '';
  if (id === BROKEN_STORE) return Promise.reject(new TypeError('connection refused'));
  const store = API_STORES[id];
  return Promise.resolve(
    store ? Response.json(store) : new Response('{"error":{}}', { status: 404 }),
  );
}

const handle = (url: string, init: RequestInit = {}, overrides: Partial<typeof env> = {}) =>
  handleStorefrontRequest(new Request(url, init), { ...env, ...overrides }, fakeApi);

describe('handleStorefrontRequest', () => {
  it('shows a store’s page in its language, with lang and dir', async () => {
    const response = await handle('https://shop.example/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-language')).toBe('ar');
    const html = await response.text();
    expect(html).toContain('<html lang="ar" dir="rtl">');
    // The store's name comes from the API, escaped like any value.
    expect(html).toContain('<h1>متجر &lt;b&gt;الأناقة&lt;/b&gt;</h1>');
    expect(html).toContain('<title>متجر &lt;b&gt;الأناقة&lt;/b&gt;</title>');
    expect(requested).toContain(`https://api.test/storefront/v1/stores/${STORE_ID}`);
    const english = await (await handle('https://english.example/')).text();
    expect(english).toContain('<html lang="en" dir="ltr">');
    expect(english).toContain('<h1>Urban Threads</h1>');
  });

  it('answers an unknown host with a 404 in the visitor’s language, naming no store', async () => {
    const response = await handle('https://unknown.example/products/x', {
      headers: { 'Accept-Language': 'en-US,en;q=0.9' },
    });
    expect(response.status).toBe(404);
    const html = await response.text();
    expect(html).toContain('<h1>Store not found</h1>');
    expect(html).not.toContain(STORE_ID);
    const arabic = await handle('https://unknown.example/');
    expect(await arabic.text()).toContain('<html lang="ar" dir="rtl">');
  });

  it('finds the store from the URL host alone, ignoring forwarded hosts', async () => {
    const response = await handle('https://unknown.example/', {
      headers: { 'X-Forwarded-Host': 'shop.example', Forwarded: 'host=shop.example' },
    });
    expect(response.status).toBe(404);
    expect((await handle('https://SHOP.example./')).status).toBe(200);
    expect((await handle('http://127.0.0.1/')).status).toBe(404);
  });

  it('redirects a store’s other hosts to its main one, keeping path and query only', async () => {
    const response = await handle('https://www.shop.example/collections/new?page=2');
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('https://shop.example/collections/new?page=2');
    const tricky = await handle('https://www.shop.example//evil.example/x');
    expect(new URL(tricky.headers.get('location') ?? '').host).toBe('shop.example');
    const local = await handle('http://www.shop.example:4330/a');
    expect(local.headers.get('location')).toBe('http://shop.example:4330/a');
  });

  it('treats a store the API does not show as not found', async () => {
    const response = await handle('https://hidden.example/', {
      headers: { 'Accept-Language': 'en' },
    });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain('Store not found');
  });

  it('asks to try again when the API cannot answer, refuses the token, or is not configured', async () => {
    const cases = [
      handle('https://broken.example/'),
      handle(
        'https://shop.example/',
        {},
        { STOREFRONT_API_TOKEN: 'wrong-token-of-32-characters-at-least' },
      ),
      handle('https://shop.example/', {}, { API_ORIGIN: '' }),
    ];
    for (const response of await Promise.all(cases)) {
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe('30');
    }
    const broken = await handle('https://broken.example/');
    expect(await broken.text()).toContain('Temporarily unavailable');
  });

  it('accepts only GET and HEAD', async () => {
    const response = await handle('https://shop.example/', { method: 'POST', body: 'x' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, HEAD');
    const head = await handle('https://shop.example/', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });

  it('answers the health check on any host', async () => {
    const response = await handle('http://127.0.0.1:4330/health/live');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('ok');
  });

  it('sends the security headers, HSTS over HTTPS only, and caches nothing yet', async () => {
    const secure = await handle('https://shop.example/');
    expect(secure.headers.get('strict-transport-security')).toBe('max-age=63072000');
    const policy = secure.headers.get('content-security-policy') ?? '';
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("img-src 'self' data: https://images.example");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain('upgrade-insecure-requests');
    expect(secure.headers.get('x-content-type-options')).toBe('nosniff');
    expect(secure.headers.get('x-frame-options')).toBe('DENY');
    expect(secure.headers.get('cache-control')).toBe('no-store');
    expect(secure.headers.get('x-robots-tag')).toBe('noindex');
    const plain = await handle('http://shop.example/');
    expect(plain.headers.get('strict-transport-security')).toBeNull();
    expect(plain.headers.get('content-security-policy')).not.toContain('upgrade-insecure-requests');
  });
});
