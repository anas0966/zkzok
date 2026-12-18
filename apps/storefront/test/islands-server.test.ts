// What the islands ask of the Worker (docs/tasks/P3-05a-storefront-islands.md): the market
// picker's `/market` link, the search suggestions' JSON, and the islands' manifest and budget.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIslands, checkIslandManifest, ISLANDS_BUDGET_BYTES } from '../scripts/islands.ts';
import { handleStorefrontRequest } from '../src/handler.ts';
import { readMarketChoice } from '../src/market.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  TOKEN,
} from './fake-platform-api.ts';

const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads'),
    products: [
      buildFakeProduct('linen-shirt', 'قميص كتان', 25_000),
      buildFakeProduct('linen-dress', 'فستان كتان', 49_000),
      buildFakeProduct('wool-scarf', 'وشاح صوف', 12_000),
    ],
    collections: [],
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
 * Asks the Worker for a path of the store.
 *
 * @param path - The path and query.
 * @returns The response.
 */
function openPath(path: string): Promise<Response> {
  return handleStorefrontRequest(new Request(`https://shop.example${path}`), env, api.fetch);
}

describe('the market picker', () => {
  it('keeps a country code for a year and returns to the page', async () => {
    const response = await openPath('/market?country=SA&return=%2Fen%2Fsearch%3Fq%3Dx');
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/en/search?q=x');
    expect(response.headers.get('set-cookie')).toBe(
      'market=SA; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly; Secure',
    );
  });

  it('sets nothing for a code that is not a country, and never leaves the site', () => {
    for (const target of ['//evil.example', 'https://evil.example', '/\\evil.example']) {
      const choice = readMarketChoice(
        new URL(`http://shop.example/market?country=sa&return=${encodeURIComponent(target)}`),
      );
      expect(choice).toEqual({ cookie: null, location: '/' });
    }
    // Over HTTP (local), the cookie is not marked Secure.
    expect(readMarketChoice(new URL('http://shop.example/market?country=JO')).cookie).not.toContain(
      'Secure',
    );
  });

  it('lists the store’s markets as links in the header, the current one marked', async () => {
    const html = await (await openPath('/products/linen-shirt?x=1')).text();
    expect(html).toContain(
      `href="/market?country=SA&amp;return=%2Fproducts%2Flinen-shirt%3Fx%3D1">المملكة العربية السعودية · SAR`,
    );
    expect(html).toMatch(/aria-current="true">الأردن · JOD/u);
    // Snippets see the page's objects: the breadcrumbs' home link and the search's addresses.
    expect(html).toContain('<li><a href="/">الرئيسية</a></li>');
    expect(html).toContain('data-endpoint="/search/suggest"');
  });
});

describe('search suggestions', () => {
  it('suggests products with their address, price and image, in the page’s language', async () => {
    const response = await openPath('/en/search/suggest?q=%D9%83%D8%AA%D8%A7%D9%86');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    const answer = (await response.json()) as Record<string, unknown>;
    expect(answer).toMatchObject({
      url: '/en/search?q=%D9%83%D8%AA%D8%A7%D9%86',
      allLabel: 'All results for “\u2068كتان\u2069”',
      status: '2 products',
      products: [
        {
          title: 'قميص كتان',
          url: '/en/products/linen-shirt',
          price: 'JOD\u00a025.000',
          image: { src: 'https://images.example/linen-shirt.webp' },
        },
        { title: 'فستان كتان', url: '/en/products/linen-dress' },
      ],
    });
  });

  it('suggests nothing under two letters, without asking the platform', async () => {
    api.requested.length = 0;
    const answer = (await (await openPath('/search/suggest?q=%20%D9%83%20')).json()) as {
      products: unknown[];
      status: string;
    };
    expect(answer.products).toEqual([]);
    expect(answer.status).toBe('لا منتجات');
    expect(api.requested.some((path) => path.includes('/products'))).toBe(false);
  });
});

describe('the islands', () => {
  it('are built by content, listed in the committed manifest, and within the budget', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'islands-'));
    const source = new URL('../themes/default/islands', import.meta.url).pathname;
    const committed = new URL('../themes/default/islands.json', import.meta.url).pathname;
    const manifestCopy = join(folder, 'islands.json');
    writeFileSync(manifestCopy, readFileSync(committed));
    expect(await checkIslandManifest({ source, manifest: manifestCopy, output: folder })).toEqual(
      [],
    );
    const manifest = await buildIslands({
      source,
      manifest: manifestCopy,
      output: join(folder, 'out'),
    });
    const total = Object.values(manifest).reduce((sum, island) => sum + island.gzipBytes, 0);
    expect(total).toBeLessThanOrEqual(ISLANDS_BUDGET_BYTES);
    for (const [name, island] of Object.entries(manifest)) {
      expect(island.file).toMatch(new RegExp(`^${name}\\.[0-9a-f]{10}\\.js$`, 'u'));
      expect(readFileSync(join(folder, 'out', island.file), 'utf8')).toContain(
        'customElements.define',
      );
    }
    writeFileSync(manifestCopy, '{}\n');
    expect(await checkIslandManifest({ source, manifest: manifestCopy, output: folder })).toEqual([
      'islands.json is out of date: run `pnpm islands`.',
    ]);
  });
});
