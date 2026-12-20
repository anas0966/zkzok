// The sitemap's addresses (docs/tasks/P3-09-seo.md): the home page and visible content
// pages, visible collections, and published products page by page; nothing for a store
// behind its password.
import { describe, expect, it } from 'vitest';
import { createCollection, createProduct } from '../src/modules/catalog/index.ts';
import {
  createContentPage,
  listSitemapEntries,
  saveStorePreferences,
} from '../src/modules/online-store/index.ts';
import { imgproxy } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const shop = { database: client, urls: imgproxy };

describe('sitemap entries', () => {
  it('lists only what shoppers may see, and nothing behind a password', async () => {
    const { owner, storeId } = await createCatalogStore();
    await createProduct(client, owner, storeId, {
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      status: 'active',
      variants: [{ priceMinor: 1000 }],
    });
    await createProduct(client, owner, storeId, {
      title: 'Draft',
      handle: 'draft',
      status: 'draft',
      variants: [{ priceMinor: 1000 }],
    });
    await createCollection(client, owner, storeId, { title: 'Linen', kind: 'manual' });
    await createContentPage(client, owner, storeId, { title: { ar: 'من نحن' }, handle: 'about' });
    await createContentPage(client, owner, storeId, {
      title: { ar: 'مخفية' },
      handle: 'hidden',
      published: false,
    });

    const products = await listSitemapEntries(shop, storeId, 'products', 1);
    expect(products?.entries.map((entry) => entry.path)).toEqual(['/products/linen-shirt']);
    expect(products?.entries[0]?.updatedAt).toBeInstanceOf(Date);
    expect(products?.productPages).toBe(1);
    expect((await listSitemapEntries(shop, storeId, 'products', 2))?.entries).toEqual([]);
    expect(
      (await listSitemapEntries(shop, storeId, 'collections'))?.entries.map((entry) => entry.path),
    ).toEqual(['/collections/linen']);
    expect(
      (await listSitemapEntries(shop, storeId, 'pages'))?.entries.map((entry) => entry.path),
    ).toEqual(['/', '/pages/about']);

    await saveStorePreferences(client, owner, storeId, {
      password: 'opening-day',
      passwordEnabled: true,
    });
    expect(await listSitemapEntries(shop, storeId, 'pages')).toBeNull();
  });
});
