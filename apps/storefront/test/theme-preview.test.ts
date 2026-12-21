// A theme preview in the Worker (docs/decisions/0022-theme-preview-tokens.md): the token from
// the address or the cookie, passed to the platform; a draft page that only the admin may
// frame, never indexed, with its banner; anything else the published store.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { buildStorefrontSecurityHeaders } from '../src/security-headers.ts';
import { readThemePreviewToken } from '../src/theme-preview.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  PREVIEW_TOKEN,
  TOKEN,
} from './fake-platform-api.ts';

const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads', 'ar', { announcement: 'الإعلان المنشور' }),
    products: [buildFakeProduct('linen', 'قميص', 45_000)],
    collections: [],
  },
});
const env = {
  STORE_HOSTS: createFakeHostTable({
    'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  }),
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
  ADMIN_ORIGIN: 'https://admin.zkzok.com',
};

/**
 * Opens the store's home page.
 *
 * @param query - The address's query.
 * @param cookie - The request's cookie.
 * @returns The response and its page.
 */
async function openHome(query = '', cookie?: string) {
  const response = await handleStorefrontRequest(
    new Request(`https://shop.example/${query}`, cookie ? { headers: { Cookie: cookie } } : {}),
    env,
    api.fetch,
  );
  return { response, html: await response.text() };
}

describe('theme previews', () => {
  it('shows the draft for a token the platform accepts, framed by the admin alone', async () => {
    const { response, html } = await openHome(`?preview_theme=${PREVIEW_TOKEN}`);
    expect(html).toContain('إعلان المسودة');
    expect(html).toContain('معاينة المسودة');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    // Isolated as the admin is, in every browser (Safari has no `credentialless`, P3-12):
    // its images come with CORS, which the image service grants to any origin.
    expect(response.headers.get('cross-origin-embedder-policy')).toBe('require-corp');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
    expect(html).toMatch(
      /<img src="https:\/\/images\.example\/[^"]+"[^>]* crossorigin="anonymous"/u,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-security-policy')).toContain(
      'frame-ancestors https://admin.zkzok.com',
    );
    expect(response.headers.get('x-frame-options')).toBeNull();
    expect(response.headers.get('set-cookie')).toBe(
      `theme_preview=${PREVIEW_TOKEN}; Path=/; Max-Age=1800; HttpOnly; SameSite=None; Secure; Partitioned`,
    );
    expect(api.requested.at(-3)).toContain(`preview=${encodeURIComponent(PREVIEW_TOKEN)}`);
  });

  it('keeps the preview from its cookie while moving around the frame', async () => {
    const { response, html } = await openHome('', `theme_preview=${PREVIEW_TOKEN}`);
    expect(html).toContain('إعلان المسودة');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('shows the published store for any other token, unframeable as always', async () => {
    for (const query of ['?preview_theme=v1.forged.1.token', '?preview_theme=<script>', '']) {
      const { response, html } = await openHome(query);
      expect(html).toContain('الإعلان المنشور');
      expect(html).not.toContain('معاينة المسودة');
      expect(response.headers.get('x-robots-tag')).toBeNull();
      expect(response.headers.get('cross-origin-embedder-policy')).toBeNull();
      // The store's own pages load images as always.
      expect(html).toContain('<img src="https://images.example/');
      expect(html).not.toContain('crossorigin');
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(response.headers.get('x-frame-options')).toBe('DENY');
    }
  });

  it('reads only a token-shaped value', () => {
    const url = (query: string) => new URL(`https://shop.example/${query}`);
    const request = (cookie: string) =>
      new Request('https://shop.example/', { headers: { Cookie: cookie } });
    expect(readThemePreviewToken(request(''), url('?preview_theme=a.b c'))).toBeNull();
    expect(readThemePreviewToken(request('theme_preview=x"y'), url(''))).toBeNull();
    expect(readThemePreviewToken(request('a=1; theme_preview=v1.a.1.b'), url(''))).toEqual({
      token: 'v1.a.1.b',
      fromAddress: false,
    });
    expect(
      buildStorefrontSecurityHeaders({ secure: false, imageOrigins: [], frameAncestors: [] })[
        'X-Frame-Options'
      ],
    ).toBe('DENY');
  });
});
