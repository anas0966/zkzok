// Redirects and preferences in the Worker (docs/tasks/P3-06d-redirects-preferences.md): a
// path no page answers follows its redirect (keeping the query), a page that exists is never
// redirected, the home page's listing and share image, and a password-protected store: its
// page, a wrong or limited attempt, the access cookie, and the merchant's preview; and a store
// its owner's subscription closed (P5-12): "back soon" everywhere, and nothing taken.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { isStoreShut } from '../src/routes.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  ACCESS_TOKEN,
  buildFakeStore,
  createFakePlatformApi,
  PREVIEW_TOKEN,
  TOKEN,
} from './fake-platform-api.ts';

const OPEN_STORE = 'f0000000-0000-4000-8000-000000000001';
const CLOSED_STORE = 'f0000000-0000-4000-8000-000000000002';
const shareImage = {
  id: 'img-share',
  alt: '',
  width: 1200,
  height: 628,
  src: 'https://images.test/share-1200.webp',
  srcset: { avif: '', webp: '' },
};
const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads'),
    products: [],
    collections: [],
    password: 'open-sesame',
  },
  [OPEN_STORE]: {
    store: {
      ...buildFakeStore(OPEN_STORE, 'Linen House'),
      preferences: {
        home: { title: 'ملابس كتان في عمّان', description: 'قمصان وفساتين كتان' },
        shareImage,
        passwordMessage: null,
        trackers: [],
      },
    },
    products: [],
    collections: [],
    redirects: { '/shop/summer-sale': '/collections/sale', '/': '/never' },
  },
  // Closed by its owner's subscription (P5-12).
  [CLOSED_STORE]: {
    store: { ...buildFakeStore(CLOSED_STORE, 'Home Goods'), closed: true },
    products: [],
    collections: [],
  },
});
const env = {
  STORE_HOSTS: createFakeHostTable({
    'locked.example': { storeId: STORE_ID, primaryHost: 'locked.example', defaultLocale: 'ar' },
    'open.example': { storeId: OPEN_STORE, primaryHost: 'open.example', defaultLocale: 'ar' },
    'closed.example': { storeId: CLOSED_STORE, primaryHost: 'closed.example', defaultLocale: 'ar' },
  }),
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
};

/**
 * Sends a request to the Worker.
 *
 * @param url - The address.
 * @param init - The method, headers and body.
 * @returns The response and its body.
 */
async function send(url: string, init: RequestInit = {}) {
  const response = await handleStorefrontRequest(new Request(url, init), env, api.fetch);
  return { response, html: await response.text() };
}

describe('redirects', () => {
  it('sends a path no page answers on, keeping its query; never a page that exists', async () => {
    const moved = await send('https://open.example/shop/summer-sale?utm=x');
    expect(moved.response.status).toBe(301);
    expect(moved.response.headers.get('location')).toBe('/collections/sale?utm=x');
    expect((await send('https://open.example/')).response.status).toBe(200);
    expect((await send('https://open.example/nothing')).response.status).toBe(404);
  });
});

describe('the home page’s listing', () => {
  it('shows the merchant’s title, description and share image', async () => {
    const { html } = await send('https://open.example/');
    expect(html).toContain('<title>ملابس كتان في عمّان</title>');
    expect(html).toContain('<meta name="description" content="قمصان وفساتين كتان">');
    expect(html).toContain('<meta property="og:title" content="ملابس كتان في عمّان">');
    expect(html).toContain(
      '<meta property="og:image" content="https://images.test/share-1200.webp">',
    );
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });
});

describe('a password-protected store', () => {
  it('shows its password page, and lets the right password in with a cookie', async () => {
    const page = await send('https://locked.example/products/x');
    expect(page.response.status).toBe(200);
    expect(page.html).toContain('<form class="password-form" method="post" action="/password">');
    expect(page.html).toContain('name="return_to" value="/products/x"');
    expect(page.html).not.toContain('class="header__nav"');
    expect(page.response.headers.get('x-robots-tag')).toBe('noindex');
    expect(page.response.headers.get('cache-control')).toBe('no-store');

    const post = (password: string) =>
      send('https://locked.example/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password, return_to: '/products/x' }).toString(),
      });
    const wrong = await post('guess');
    expect(wrong.response.status).toBe(403);
    expect(wrong.html).toContain('class="password-form__error"');
    expect((await post('too-many')).response.status).toBe(429);
    const right = await post('open-sesame');
    expect(right.response.status).toBe(303);
    expect(right.response.headers.get('location')).toBe('/products/x');
    expect(right.response.headers.get('set-cookie')).toBe(
      `store_access=${ACCESS_TOKEN}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
    );

    const inside = await send('https://locked.example/', {
      headers: { Cookie: `store_access=${ACCESS_TOKEN}` },
    });
    expect(inside.html).toContain('class="header__nav"');
    const preview = await send(`https://locked.example/?preview_theme=${PREVIEW_TOKEN}`);
    expect(preview.html).toContain('class="header__nav"');
  });

  it('accepts a form only at /password, and returns only to the store’s own paths', async () => {
    expect((await send('https://open.example/', { method: 'POST' })).response.status).toBe(405);
    const outside = await send('https://locked.example/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        password: 'open-sesame',
        return_to: '//evil.test/x',
      }).toString(),
    });
    expect(outside.response.headers.get('location')).toBe('/');
  });
});

describe('a closed store', () => {
  it('shows “back soon” on every path, never indexed nor kept', async () => {
    for (const path of ['/', '/products/shirt', '/collections/all', '/cart']) {
      const page = await send(`https://closed.example${path}`);
      expect(page.response.status).toBe(503);
      expect(page.html).toMatch(/We’ll be back soon|نعود قريبًا/u);
      expect(page.html).not.toContain('class="header__nav"');
      expect(page.response.headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  it('takes nothing in its cart, and keeps robots out', async () => {
    const added = await send('https://closed.example/cart/add', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://closed.example',
      },
      body: new URLSearchParams({ id: 'variant-1', quantity: '1' }).toString(),
    });
    expect(added.response.status).toBe(303);
    expect(added.response.headers.get('location')).toBe('/');
    const robots = await send('https://closed.example/robots.txt');
    expect(robots.html).toBe('User-agent: *\nDisallow: /\n');
    expect(isStoreShut({ locked: false, closed: false })).toBe(false);
  });
});
