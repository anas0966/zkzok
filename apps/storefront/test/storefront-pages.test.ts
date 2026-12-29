// The store's pages through the Worker's handler (docs/tasks/P3-04a-default-theme.md): home,
// collection, product, search and not-found, in Arabic and English, against a stand-in of the
// platform API.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  TOKEN,
} from './fake-platform-api.ts';

const sizeVariant = (
  size: string,
  amountMinor: number,
  available: boolean,
  compareAt?: number,
) => ({
  id: `v-shirt-${size}`,
  optionValues: [size],
  title: size,
  sku: null,
  price: {
    amount: { amountMinor, currency: 'JOD' as const },
    compareAt: compareAt ? { amountMinor: compareAt, currency: 'JOD' as const } : null,
  },
  available,
});
const shirt = buildFakeProduct('linen-shirt', 'قميص كتان', 25_000, {
  price: {
    min: { amountMinor: 25_000, currency: 'JOD' },
    max: { amountMinor: 27_500, currency: 'JOD' },
    compareAt: { amountMinor: 30_000, currency: 'JOD' },
  },
  options: [
    {
      name: 'المقاس',
      values: ['M', 'L', 'XL'].map((size) => ({ value: size, label: size })),
    },
  ],
  variants: [
    sizeVariant('M', 25_000, true, 30_000),
    sizeVariant('L', 27_500, true),
    sizeVariant('XL', 27_500, false),
  ],
});
const products = [
  shirt,
  buildFakeProduct('<script>', 'منتج <script>alert(1)</script>', 1_000),
  ...Array.from({ length: 30 }, (_, index) =>
    buildFakeProduct(`item-${String(index)}`, `منتج ${String(index)}`, 1_000 + index),
  ),
];
const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads'),
    products,
    collections: [
      {
        collection: {
          id: 'c1',
          handle: 'linen',
          title: 'كتان',
          descriptionHtml: '<p>قطع للصيف</p>',
          seo: { title: 'كتان', description: 'قطع كتان للصيف' },
          image: null,
        },
        handles: ['linen-shirt'],
      },
    ],
  },
});
const env = {
  STORE_HOSTS: createFakeHostTable({
    'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  }),
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
};

/**
 * Asks the Worker for a page of the store.
 *
 * @param path - The path and query.
 * @param headers - Request headers.
 * @returns The status, the page and its policy.
 */
async function openPage(path: string, headers: Record<string, string> = {}) {
  const response = await handleStorefrontRequest(
    new Request(`https://shop.example${path}`, { headers }),
    env,
    api.fetch,
  );
  return {
    status: response.status,
    html: await response.text(),
    policy: response.headers.get('content-security-policy') ?? '',
  };
}

describe('the store’s pages', () => {
  it('shows the home page with the store’s collections and newest products', async () => {
    const { status, html, policy } = await openPage('/');
    expect(status).toBe(200);
    expect(html).toContain('<html lang="ar" dir="rtl">');
    // The name is a value, so it is isolated in the sentence (bidi isolates).
    expect(html).toContain('أهلًا بك في \u2068Urban Threads\u2069');
    expect(html).toContain('href="/collections/linen"');
    expect(html).toContain('href="/products/linen-shirt"');
    expect(html).toContain('href="/en"');
    // The inline stylesheet is the only inline CSS allowed, by its fingerprint.
    expect(policy).toMatch(/style-src 'self' 'sha256-[^']+'/u);
    expect(html).not.toContain('style="');
    // Scripts are the theme's islands only, from the store's own origin, never inline; the
    // structured data (P3-09) is data the browser never runs.
    const scripts = (html.match(/<script[^>]*>[^<]*<\/script>/gu) ?? []).filter(
      (script) => !script.startsWith('<script type="application/ld+json">'),
    );
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(script).toMatch(
        /^<script type="module" src="\/islands\/[a-z-]+\.[0-9a-f]{10}\.js"><\/script>$/u,
      );
    }
  });

  it('shows the English pages under /en, with English links', async () => {
    const { html } = await openPage('/en/products/linen-shirt');
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('Add to cart');
    expect(html).toContain('href="/en/collections/linen"');
    expect(html).toContain('href="/products/linen-shirt"');
    expect(api.requested.some((path) => path.includes('locale=en'))).toBe(true);
  });

  it('shows a product with its price range, sale and images', async () => {
    const { status, html } = await openPage('/products/linen-shirt');
    expect(status).toBe(200);
    expect(html).toContain('<title>قميص كتان – Urban Threads</title>');
    // The first variant that can be bought: its price, compare-at price and saving.
    expect(html).toContain('25.000');
    expect(html).toContain('30.000');
    expect(html).toContain('وفّر 16%');
    expect(html).toContain('fetchpriority="high"');
    expect(html).toContain('<p>وصف</p>');
    // Add to cart (P4-04): a form posting the chosen variant, its button on while it sells.
    expect(html).toMatch(
      /<form class="product__buy" method="post" action="\/cart\/add" data-cart-add>/u,
    );
    expect(html).toMatch(
      /<input type="hidden" name="variant_id" value="[^"]+" data-variant-input>/u,
    );
    expect(html).not.toMatch(/<button[^>]*data-add-button[^>]*disabled/u);
  });

  it('opens on the variant the address names, and crosses out what cannot be bought', async () => {
    const { html } = await openPage('/products/linen-shirt?variant=v-shirt-L');
    expect(html).toMatch(/data-variant-price>[^<]*27\.500/u);
    expect(html).toMatch(/data-variant-save hidden>/u);
    expect(html).toMatch(/value="L" data-label="L" checked/u);
    expect(html).toMatch(/swatch is-unavailable">\s*<input[^>]*value="XL"/u);
    // Without JavaScript the options are a form that reloads on the choice.
    expect(html).toContain(
      '<form class="variant-form" method="get" action="/products/linen-shirt">',
    );
    const byValues = await openPage('/products/linen-shirt?option0=XL');
    expect(byValues.html).toMatch(/value="XL" data-label="XL" checked/u);
    expect(byValues.html).toContain('stock--out');
    // Every variant for the island, escaped inside its attribute.
    expect(html).toMatch(/data-variants="\[\{&#34;id&#34;:&#34;v-shirt-M&#34;/u);
  });

  it('escapes what the store wrote', async () => {
    const { html } = await openPage('/search?q=script');
    expect(html).toContain('منتج &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)');
  });

  it('pages a listing with "show more", and keeps the order chosen', async () => {
    const first = await openPage('/search?sort=price_desc');
    expect(first.html).toContain('عرض 24 من 32');
    expect(first.html).toContain('href="/search?sort=price_desc&amp;page=2"');
    expect(first.html).toMatch(/<option value="price_desc" selected>/u);
    const second = await openPage('/search?sort=price_desc&page=2');
    expect(second.html).toContain('عرض 32 من 32');
    expect(second.html).not.toContain('rel="next"');
    const ignored = await openPage('/search?sort=evil&page=-3');
    expect(ignored.html).toMatch(/<option value="created_desc" selected>/u);
    // With words, the most relevant come first, and no order is asked of the API.
    const searched = await openPage(`/search?q=${encodeURIComponent('منتج')}`);
    expect(searched.html).toMatch(/<option value="relevance" selected>/u);
    expect(searched.html).toContain('الأكثر صلة');
  });

  it('shows a collection with its description and products', async () => {
    const { status, html } = await openPage('/collections/linen');
    expect(status).toBe(200);
    expect(html).toContain('<h1 class="heading-1">كتان</h1>');
    expect(html).toContain('<p>قطع للصيف</p>');
    expect(html).toContain('منتج واحد');
    expect(html).toContain('<meta name="description" content="قطع كتان للصيف">');
  });

  it('answers 404 with the theme for a missing product, collection or path', async () => {
    for (const path of [
      '/products/nothing',
      '/collections/nothing',
      '/fr/products/x',
      '/wishlist',
    ]) {
      const { status, html } = await openPage(path);
      expect(status, path).toBe(404);
      expect(html, path).toContain('هذه الصفحة في إجازة');
      expect(html, path).toContain('قد يعجبك');
    }
  });

  it('reads the market from its cookie, and ignores one that is not a country code', async () => {
    await openPage('/', { Cookie: 'theme=x; market=SA' });
    expect(api.requested).toContain(`/storefront/v1/stores/${STORE_ID}?market=SA`);
    const before = api.requested.length;
    await openPage('/', { Cookie: 'market=../x' });
    expect(api.requested[before]).toBe(`/storefront/v1/stores/${STORE_ID}`);
  });
});
