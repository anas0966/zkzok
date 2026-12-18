// A collection page's filters in the Worker (docs/tasks/P3-05b-collection-filters.md): the
// form and its counts, the chips that remove a filter, filters kept by the order and the next
// page, and malformed filters dropped before asking the platform.
import { describe, expect, it } from 'vitest';
import { readStorefrontFilters } from '../src/collection-filters.ts';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  TOKEN,
} from './fake-platform-api.ts';

/**
 * Builds a product of a type, in some sizes.
 *
 * @param handle - Its handle.
 * @param productType - Its type.
 * @param sizes - Its sizes.
 * @returns The product.
 */
function buildSizedProduct(handle: string, productType: string, sizes: string[]) {
  return buildFakeProduct(handle, handle, 10_000, {
    productType,
    options: [{ name: 'المقاس', values: sizes.map((size) => ({ value: size, label: size })) }],
  });
}

const products = [
  buildSizedProduct('shirt', 'قمصان', ['S', 'M']),
  buildSizedProduct('dress', 'فساتين', ['M', 'L']),
  ...Array.from({ length: 30 }, (_, index) =>
    buildSizedProduct(`tee-${String(index)}`, 'قمصان', ['M']),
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
          descriptionHtml: '',
          seo: { title: 'كتان', description: null },
          image: null,
        },
        handles: products.map((product) => product.handle),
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
 * Opens a page of the store and returns its HTML.
 *
 * @param path - The path and query.
 * @returns The status and HTML.
 */
async function openPage(path: string) {
  const response = await handleStorefrontRequest(
    new Request(`https://shop.example${path}`),
    env,
    api.fetch,
  );
  return { status: response.status, html: await response.text() };
}

const SIZE = encodeURIComponent('filter.option.المقاس');
const TYPE_SHIRTS = `filter.type=${encodeURIComponent('قمصان')}`;

describe('readStorefrontFilters', () => {
  it('keeps the filters the platform accepts and drops the rest', () => {
    const url = new URL(
      `https://shop.example/collections/linen?sort=price_asc&filter.price.min=ten&filter.price.min=&filter.colour=x&${TYPE_SHIRTS}&${SIZE}=M&filter.price.max=60`,
    );
    expect(readStorefrontFilters(url, 'JOD')).toEqual([
      ['filter.type', 'قمصان'],
      ['filter.option.المقاس', 'M'],
      ['filter.price.max', '60'],
    ]);
  });
});

describe('the collection’s filters', () => {
  it('shows the filters with their counts, and the chosen ones as removable chips', async () => {
    const { status, html } = await openPage(
      `/collections/linen?sort=price_asc&${TYPE_SHIRTS}&${SIZE}=S&filter.price.min=bad`,
    );
    expect(status).toBe(200);
    // Only the shirt is a shirt in S.
    expect(html).toContain('منتج واحد');
    expect(html).toMatch(
      /name="filter\.type" value="قمصان" checked>\s*<span>قمصان <span class="muted">\(31\)/u,
    );
    expect(html).toMatch(/name="filter\.option\.المقاس" value="S" checked>/u);
    expect(html).toContain('<input type="hidden" name="sort" value="price_asc">');
    // The malformed price is dropped: no chip, no value.
    expect(html).not.toContain('value="bad"');
    expect(html).toContain('الفلاتر · 2');
    // Removing a chip keeps the other filter and the order, on the first page.
    expect(html).toContain(
      `<a class="chip" href="/collections/linen?sort=price_asc&amp;${SIZE}=S"><span>قمصان</span>`,
    );
    expect(html).toContain(
      `<a class="chip" href="/collections/linen?sort=price_asc&amp;${TYPE_SHIRTS}"><span>المقاس: S</span>`,
    );
    expect(html).toContain('href="/collections/linen?sort=price_asc">مسح الكل</a>');
  });

  it('keeps the filters in the order’s form and the next page', async () => {
    const { html } = await openPage(`/collections/linen?${TYPE_SHIRTS}`);
    expect(html).toContain('<input type="hidden" name="filter.type" value="قمصان">');
    expect(html).toContain(`href="/collections/linen?${TYPE_SHIRTS}&amp;page=2" rel="next"`);
    expect(
      api.requested.some(
        (path) => path.includes(`/collections/linen?`) && path.includes(TYPE_SHIRTS),
      ),
    ).toBe(true);
  });

  it('says when nothing matches, with a way back', async () => {
    const { html } = await openPage(`/collections/linen?${SIZE}=XXL`);
    expect(html).toContain('لا منتجات تطابق هذه الفلاتر.');
    expect(html).toMatch(/value="XXL" checked>/u);
  });
});
