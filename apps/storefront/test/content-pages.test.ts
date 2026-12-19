// Content pages in the Worker (docs/tasks/P3-06b-content-pages.md): a visible page in the
// asked language with its listing title and description, the theme's text styles for its
// contents, not-found for a page the shopper may not see, and a hidden page in a preview.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import {
  buildFakeStore,
  createFakePlatformApi,
  PREVIEW_TOKEN,
  TOKEN,
} from './fake-platform-api.ts';

const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads'),
    products: [],
    collections: [],
    pages: [
      {
        page: {
          handle: 'about',
          title: 'من نحن',
          bodyHtml: '<h2>قصتنا</h2><p>نصنع <strong>الكتان</strong> في عمّان.</p>',
          seo: { title: 'عن أوربان ثريدز', description: 'متجر كتان أردني' },
        },
      },
      {
        page: {
          handle: 'ramadan',
          title: 'دليل هدايا رمضان',
          bodyHtml: '<p>قريبًا</p>',
          seo: { title: 'دليل هدايا رمضان', description: null },
        },
        hidden: true,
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
  ADMIN_ORIGIN: 'https://admin.zkzok.com',
};

/**
 * Opens a path of the store.
 *
 * @param path - The path and query.
 * @returns The response and its page.
 */
async function openPath(path: string) {
  const response = await handleStorefrontRequest(
    new Request(`https://shop.example${path}`),
    env,
    api.fetch,
  );
  return { response, html: await response.text() };
}

describe('content pages in the store', () => {
  it('shows a visible page with its title, contents and listing, in the asked language', async () => {
    const { response, html } = await openPath('/pages/about');
    expect(response.status).toBe(200);
    expect(html).toContain('<h1 class="heading-2">من نحن</h1>');
    expect(html).toContain(
      '<div class="rte"><h2>قصتنا</h2><p>نصنع <strong>الكتان</strong> في عمّان.</p></div>',
    );
    expect(html).toContain('<title>عن أوربان ثريدز – Urban Threads</title>');
    expect(html).toContain('<meta name="description" content="متجر كتان أردني">');
    expect(response.headers.get('x-robots-tag')).toBeNull();

    await openPath('/en/pages/about');
    expect(api.requested).toContain(
      `/storefront/v1/stores/${STORE_ID}/pages/about?locale=en&market=JO`,
    );
  });

  it('is not found for a hidden or missing page, unless previewing the hidden one', async () => {
    expect((await openPath('/pages/ramadan')).response.status).toBe(404);
    expect((await openPath('/pages/missing')).response.status).toBe(404);
    const { response, html } = await openPath(`/pages/ramadan?preview_theme=${PREVIEW_TOKEN}`);
    expect(response.status).toBe(200);
    expect(html).toContain('دليل هدايا رمضان');
    expect(html).toContain('معاينة المسودة');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });
});
