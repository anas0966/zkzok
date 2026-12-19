// Navigation menus in the theme (docs/tasks/P3-06c-navigation-menus.md): the header's menu
// with its children in a dropdown and the drawer, the store's paths in the page's language,
// links that leave the store, the footer's columns, and the collections when there is none.
import { describe, expect, it } from 'vitest';
import { handleStorefrontRequest } from '../src/handler.ts';
import { createFakeHostTable, STORE_ID } from './fake-hosts.ts';
import { buildFakeStore, createFakePlatformApi, TOKEN } from './fake-platform-api.ts';

const link = (title: string, url: string, children: unknown[] = []) => ({
  title,
  url,
  localized: !url.startsWith('http'),
  external: url.startsWith('http'),
  children,
});

const api = createFakePlatformApi({
  [STORE_ID]: {
    store: buildFakeStore(STORE_ID, 'Urban Threads', 'ar', null, {
      header: {
        title: 'الرئيسية',
        items: [
          link('نساء', '/collections/women', [
            link('قمصان', '/collections/shirts'),
            link('فساتين', '/collections/dresses'),
          ]) as never,
          link('من نحن', '/pages/about') as never,
          link('إنستغرام', 'https://instagram.com/urban') as never,
        ],
      },
      footer: [
        { title: 'المساعدة', items: [link('الشحن', '/pages/shipping') as never] },
        { title: 'من نحن', items: [link('قصتنا', '/pages/story') as never] },
      ],
    }),
    products: [],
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
 * Opens a path of the store.
 *
 * @param path - The path.
 * @returns The page.
 */
async function openPage(path: string): Promise<string> {
  const response = await handleStorefrontRequest(
    new Request(`https://shop.example${path}`),
    env,
    api.fetch,
  );
  return response.text();
}

describe('menus in the theme', () => {
  it('shows the header menu with its children, and the footer columns', async () => {
    const html = await openPage('/');
    const nav = /<nav class="header__nav"[\s\S]*?<\/nav>/u.exec(html)?.[0] ?? '';
    expect(nav).toContain('<summary>نساء');
    expect(nav).toContain('<a href="/collections/shirts">قمصان</a>');
    // The parent itself stays reachable from its dropdown.
    expect(nav).toContain('<a href="/collections/women">');
    expect(nav).toContain('<a href="/pages/about">من نحن</a>');
    expect(nav).toContain('<a href="https://instagram.com/urban" rel="noopener">إنستغرام</a>');
    const drawer =
      /<details class="drawer">[\s\S]*?<\/details>\s*<\/details-dismiss>/u.exec(html)?.[0] ?? '';
    expect(drawer).toContain('<a href="/collections/dresses">فساتين</a>');
    const footer = /<footer[\s\S]*?<\/footer>/u.exec(html)?.[0] ?? '';
    expect(footer).toContain('<p class="footer__heading">المساعدة</p>');
    expect(footer).toContain('<a href="/pages/story">قصتنا</a>');
  });

  it('prefixes the store’s paths with the page’s language, never an address', async () => {
    const html = await openPage('/en');
    expect(html).toContain('<a href="/en/collections/shirts">قمصان</a>');
    expect(html).toContain('<a href="/en/pages/shipping">الشحن</a>');
    expect(html).toContain('<a href="https://instagram.com/urban" rel="noopener">');
  });
});
