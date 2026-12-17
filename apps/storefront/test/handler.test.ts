import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';

const table = createFakeHostTable({
  'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  'www.shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  'english.example': { storeId: STORE_ID, primaryHost: 'english.example', defaultLocale: 'en' },
});
const env = { STORE_HOSTS: table, IMAGE_ORIGINS: 'https://images.example' };

const handle = (url: string, init: RequestInit = {}) =>
  handleStorefrontRequest(new Request(url, init), env);

describe('handleStorefrontRequest', () => {
  it('shows a store’s page in its language, with lang and dir', async () => {
    const response = await handle('https://shop.example/');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('content-language')).toBe('ar');
    const html = await response.text();
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('<h1>قريبًا</h1>');
    const english = await (await handle('https://english.example/')).text();
    expect(english).toContain('<html lang="en" dir="ltr">');
    expect(english).toContain('<h1>Coming soon</h1>');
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
