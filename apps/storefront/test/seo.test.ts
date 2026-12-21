// What search engines read (P3-09): canonical and language links, structured data, robots.txt
// and the sitemaps, from the builders up to the Worker's answers.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import {
  buildPageLinks,
  buildProductStructuredData,
  buildStoreStructuredData,
  encodeStructuredData,
} from '../src/seo.ts';
import type { PlatformApiClient } from '../src/platform-api.ts';
import {
  readSearchEngineFile,
  readSitemapFile,
  renderRobotsTxt,
  renderSitemapFile,
  renderSitemapIndex,
} from '../src/sitemap.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  TOKEN,
} from './fake-platform-api.ts';

const LOCKED_STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf70';
const languages = { locales: ['ar', 'en'] as const, defaultLocale: 'ar' as const };

const table = createFakeHostTable({
  'shop.example': { storeId: STORE_ID, primaryHost: 'shop.example', defaultLocale: 'ar' },
  'locked.example': { storeId: LOCKED_STORE, primaryHost: 'locked.example', defaultLocale: 'ar' },
});
const env = {
  STORE_HOSTS: table,
  IMAGE_ORIGINS: 'https://images.example',
  API_ORIGIN: 'https://api.test',
  STOREFRONT_API_TOKEN: TOKEN,
};
const shirt = buildFakeProduct('shirt', 'قميص </script><script>alert(1)</script>', 12_500, {
  variants: [
    {
      id: 'v-1',
      optionValues: ['أزرق'],
      title: 'أزرق',
      sku: 'SH-1',
      price: { amount: { amountMinor: 12_500, currency: 'JOD' }, compareAt: null },
      available: true,
    },
    {
      id: 'v-2',
      optionValues: ['أحمر'],
      title: 'أحمر',
      sku: null,
      price: { amount: { amountMinor: 13_000, currency: 'JOD' }, compareAt: null },
      available: false,
    },
  ],
});
const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'متجر الأناقة'),
    products: [shirt],
    collections: [
      {
        collection: {
          id: 'c1',
          handle: 'summer',
          title: 'صيف',
          descriptionHtml: '',
          seo: { title: 'صيف', description: null },
          image: null,
        },
        handles: ['shirt'],
      },
    ],
    pages: [
      {
        page: {
          handle: 'about',
          title: 'من نحن',
          bodyHtml: '<p>نحن</p>',
          seo: { title: 'من نحن', description: null },
        },
      },
    ],
  },
  [LOCKED_STORE]: {
    store: buildFakeStore(LOCKED_STORE, 'مغلق'),
    products: [shirt],
    collections: [],
    password: 'secret',
  },
});
const handle = (url: string) => handleStorefrontRequest(new Request(url), env, api.fetch);

/**
 * Reads the JSON-LD blocks of a page.
 *
 * @param html - The page.
 * @returns Each block, parsed.
 */
function readStructuredData(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gsu)].map(
    (match) => JSON.parse(match[1] ?? 'null') as unknown,
  );
}

describe('buildPageLinks', () => {
  it('builds the canonical address and each language’s, keeping only a later list page', () => {
    const links = buildPageLinks(
      new URL('https://shop.example/en/collections/summer?sort=price_asc&page=2&filter.x=1'),
      '/collections/summer',
      'en',
      languages,
    );
    expect(links.canonical).toBe('https://shop.example/en/collections/summer?page=2');
    expect(links.alternates).toEqual([
      { hreflang: 'ar', href: 'https://shop.example/collections/summer?page=2' },
      { hreflang: 'en', href: 'https://shop.example/en/collections/summer?page=2' },
      { hreflang: 'x-default', href: 'https://shop.example/collections/summer?page=2' },
    ]);
    const home = buildPageLinks(new URL('https://shop.example/en?page=1'), '/', 'en', languages);
    expect(home.canonical).toBe('https://shop.example/en');
    expect(home.alternates[0]?.href).toBe('https://shop.example/');
  });
});

describe('structured data', () => {
  it('writes JSON nothing in which can close its script element', () => {
    const text = encodeStructuredData({ name: '</script><b>&\u2028' });
    expect(text).not.toMatch(/[<>&\u2028]/u);
    expect(JSON.parse(text)).toEqual({ name: '</script><b>&\u2028' });
  });

  it('describes a product with an offer per variant, priced in major units', () => {
    const product = buildProductStructuredData(shirt, 'https://shop.example/products/shirt') as {
      offers: { price: string; priceCurrency: string; availability: string; sku?: string }[];
      brand: { name: string };
    };
    expect(product.brand.name).toBe('Atelier');
    expect(product.offers).toMatchObject([
      {
        price: '12.500',
        priceCurrency: 'JOD',
        availability: 'https://schema.org/InStock',
        sku: 'SH-1',
      },
      { price: '13.000', availability: 'https://schema.org/OutOfStock' },
    ]);
    expect(product.offers[1]).not.toHaveProperty('sku');
  });

  it('describes the store as a searchable website', () => {
    const [site] = buildStoreStructuredData({ name: 'S', url: 'https://shop.example/en' }) as {
      potentialAction: { target: string };
    }[];
    expect(site?.potentialAction.target).toBe(
      'https://shop.example/en/search?q={search_term_string}',
    );
  });
});

describe('robots and sitemaps', () => {
  it('lists nothing of a locked store, without asking the platform (P3-12)', async () => {
    const asked: string[] = [];
    const platform = {
      listSitemapEntries: (storeId: string) => {
        asked.push(storeId);
        return Promise.resolve({ entries: [{ path: '/', updatedAt: null }], productPages: 1 });
      },
    } as unknown as PlatformApiClient;
    const locked = { ...buildFakeStore(STORE_ID, 'مغلق'), locked: true };
    for (const path of ['/sitemap.xml', '/sitemaps/products-1.xml', '/sitemaps/pages.xml']) {
      const file = await readSearchEngineFile(
        platform,
        locked,
        new URL(`https://s.example${path}`),
      );
      expect(file?.status).toBe(404);
    }
    expect(asked).toEqual([]);
  });

  it('reads only the sitemap paths it serves', () => {
    expect(readSitemapFile('/sitemap.xml')).toEqual({ kind: 'index' });
    expect(readSitemapFile('/sitemaps/products-3.xml')).toEqual({ kind: 'products', page: 3 });
    for (const path of [
      '/sitemaps/products-0.xml',
      '/sitemaps/products-x.xml',
      '/sitemaps/other.xml',
    ]) {
      expect(readSitemapFile(path)).toBeNull();
    }
  });

  it('keeps crawlers out of a locked store, and out of search otherwise', () => {
    expect(renderRobotsTxt('https://s.example', true)).toBe('User-agent: *\nDisallow: /\n');
    const open = renderRobotsTxt('https://s.example', false);
    expect(open).toContain('Disallow: /search\n');
    expect(open).toContain('Sitemap: https://s.example/sitemap.xml');
  });

  it('lists each file and each address in every language, escaped', () => {
    expect(renderSitemapIndex('https://s.example', 2)).toContain(
      '<loc>https://s.example/sitemaps/products-2.xml</loc>',
    );
    const xml = renderSitemapFile(
      'https://s.example',
      [{ path: '/products/a&b', updatedAt: '2026-12-01T10:00:00.000Z' }],
      languages,
    );
    expect(xml).toContain('<loc>https://s.example/products/a%26b</loc>');
    expect(xml).toContain('<loc>https://s.example/en/products/a%26b</loc>');
    expect(xml).toContain(
      '<xhtml:link rel="alternate" hreflang="en" href="https://s.example/en/products/a%26b"/>',
    );
    expect(xml).toContain('<lastmod>2026-12-01T10:00:00.000Z</lastmod>');
    expect(
      renderSitemapFile(
        'https://s.example',
        [{ path: '/products/قميص', updatedAt: null }],
        languages,
      ),
    ).toContain('<loc>https://s.example/products/%D9%82%D9%85%D9%8A%D8%B5</loc>');
  });
});

describe('the Worker’s answers', () => {
  it('gives a product page its canonical, languages and structured data', async () => {
    const html = await (await handle('https://shop.example/products/shirt?variant=v-2')).text();
    expect(html).toContain('<link rel="canonical" href="https://shop.example/products/shirt">');
    expect(html).toContain(
      '<link rel="alternate" hreflang="en" href="https://shop.example/en/products/shirt">',
    );
    expect(html).toContain('hreflang="x-default"');
    expect(html).not.toContain('<meta name="robots"');
    // The title's markup never closes the element.
    expect(html).not.toContain('</script><script>alert(1)');
    const types = readStructuredData(html).map((item) => (item as { '@type': string })['@type']);
    expect(types).toEqual(['Product', 'BreadcrumbList']);
  });

  it('gives the home page the website and organization, and keeps search out of the index', async () => {
    const home = await (await handle('https://shop.example/')).text();
    expect(readStructuredData(home).map((item) => (item as { '@type': string })['@type'])).toEqual([
      'WebSite',
      'Organization',
    ]);
    const search = await (await handle('https://shop.example/search?q=x')).text();
    expect(search).toContain('<meta name="robots" content="noindex">');
    expect(search).not.toContain('rel="canonical"');
    const missing = await handle('https://shop.example/products/none');
    expect(missing.status).toBe(404);
    const missingHtml = await missing.text();
    expect(missingHtml).toContain('<meta name="robots" content="noindex">');
    expect(readStructuredData(missingHtml)).toEqual([]);
  });

  it('serves robots.txt and the sitemaps on the store’s host', async () => {
    const robots = await handle('https://shop.example/robots.txt');
    expect(robots.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await robots.text()).toContain('Sitemap: https://shop.example/sitemap.xml');
    const index = await handle('https://shop.example/sitemap.xml');
    expect(index.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(await index.text()).toContain('https://shop.example/sitemaps/products-1.xml');
    const products = await (await handle('https://shop.example/sitemaps/products-1.xml')).text();
    expect(products).toContain('<loc>https://shop.example/products/shirt</loc>');
    const pages = await (await handle('https://shop.example/sitemaps/pages.xml')).text();
    expect(pages).toContain('<loc>https://shop.example/</loc>');
    expect(pages).toContain('<loc>https://shop.example/en</loc>');
    expect(pages).toContain('<loc>https://shop.example/pages/about</loc>');
    const collections = await (
      await handle('https://shop.example/sitemaps/collections.xml')
    ).text();
    expect(collections).toContain('<loc>https://shop.example/collections/summer</loc>');
    expect((await handle('https://shop.example/sitemaps/products-2.xml')).status).toBe(404);
  });

  it('asks crawlers to stay out of a locked store and lists nothing of it', async () => {
    expect(await (await handle('https://locked.example/robots.txt')).text()).toBe(
      'User-agent: *\nDisallow: /\n',
    );
    expect((await handle('https://locked.example/sitemap.xml')).status).toBe(404);
    const page = await (await handle('https://locked.example/products/shirt')).text();
    expect(page).not.toContain('rel="canonical"');
    expect(page).not.toContain('application/ld+json');
  });
});
