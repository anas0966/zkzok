// Product search with Meilisearch (docs/tasks/P5-11-arabic-search.md, ADR-0034), against the
// engine the tests run with: products reach the index from the database's changes; Arabic
// spellings people mix up find each other, "ال" is split from its word, and an English
// translation finds the product; a store's token sees no other store's products; the
// storefront finds live products only; a deleted product leaves the index; and with the
// engine down, the admin's list searches the database as before.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createProduct,
  deleteProducts,
  listProducts,
  saveProductTranslation,
  type ProductSearch,
} from '../src/modules/catalog/index.ts';
import {
  createProductSearch,
  createSearchEngine,
  createStoreSearchToken,
  ensureProductIndex,
  syncSearchChanges,
  readProductSearchKey,
  readSearchConfig,
  requestStoreReindex,
  type SearchEngine,
} from '../src/modules/search/index.ts';
import { client, createCatalogStore } from './store-harness.ts';

/** This run's own index, removed after. */
const config = readSearchConfig({
  ...process.env,
  MEILI_PRODUCT_INDEX: `products_test_${randomUUID().slice(0, 8)}`,
});
if (!config) throw new Error('MEILI_URL is required for the search tests');
const engine: SearchEngine = createSearchEngine(config);
const search: ProductSearch = createProductSearch(engine);

beforeAll(async () => {
  await ensureProductIndex(engine);
});

afterAll(async () => {
  await engine.client.deleteIndex(config.productIndex).waitTask();
  const key = await readProductSearchKey(engine);
  await engine.client.deleteKey(key.uid);
});

/**
 * Indexes every change waiting, as the worker's passes do (other files' products too).
 */
async function indexEverything(): Promise<void> {
  while ((await syncSearchChanges(client, engine)) > 0) {
    // Another pass until the outbox is empty.
  }
}

/**
 * Creates a product with one variant.
 *
 * @param store - The store and its owner.
 * @param store.owner - The owner.
 * @param store.storeId - The store.
 * @param title - The title.
 * @param status - Draft or active.
 * @returns The product's id.
 */
async function addProduct(
  store: { owner: string; storeId: string },
  title: string,
  status: 'draft' | 'active' = 'active',
): Promise<string> {
  const created = await createProduct(client, store.owner, store.storeId, {
    title,
    status,
    variants: [{ priceMinor: 10_000, sku: `SKU-${randomUUID().slice(0, 6)}` }],
  });
  return created.product.id;
}

describe('the product index', () => {
  it('finds Arabic spellings people mix up, the word without "ال", and a translation', async () => {
    const store = await createCatalogStore();
    const red = await addProduct(store, 'قميص أحمر');
    const coffee = await addProduct(store, 'قهوة عربية');
    const bag = await addProduct(store, 'الحقيبة الجلدية');
    await saveProductTranslation(client, store.owner, store.storeId, red, {
      locale: 'en',
      title: 'Red shirt',
    });
    await indexEverything();
    const find = (text: string) => search.findProductIds(store.storeId, text, 'storefront');
    expect(await find('احمر')).toEqual([red]);
    expect(await find('قهوه')).toEqual([coffee]);
    expect(await find('حقيبة')).toEqual([bag]);
    expect(await find('shirt')).toEqual([red]);
    expect(await find('قمِيص')).toEqual([red]);
    // Nothing found: the database is asked too (a product may not be indexed yet).
    expect(await find('زيتون')).toBeNull();
  });

  it('gives each store its own products only, through its token', async () => {
    const first = await createCatalogStore();
    const second = await createCatalogStore();
    const ours = await addProduct(first, 'وشاح حرير');
    const theirs = await addProduct(second, 'وشاح صوف');
    await indexEverything();
    expect(await search.findProductIds(first.storeId, 'وشاح', 'admin')).toEqual([ours]);
    expect(await search.findProductIds(second.storeId, 'وشاح', 'admin')).toEqual([theirs]);
    // A token is made for a store id only.
    const key = await readProductSearchKey(engine);
    await expect(createStoreSearchToken(key, config.productIndex, '" OR 1=1')).rejects.toThrow(
      /malformed/u,
    );
  });

  it('shows the storefront live products only, and forgets a deleted one', async () => {
    const store = await createCatalogStore();
    const live = await addProduct(store, 'عطر عود');
    const draft = await addProduct(store, 'عطر مسك', 'draft');
    await indexEverything();
    expect(await search.findProductIds(store.storeId, 'عطر', 'storefront')).toEqual([live]);
    expect(
      [...((await search.findProductIds(store.storeId, 'عطر', 'admin')) ?? [])].sort(),
    ).toEqual([live, draft].sort());
    await deleteProducts(client, store.owner, store.storeId, [live]);
    await indexEverything();
    expect(await search.findProductIds(store.storeId, 'عطر', 'admin')).toEqual([draft]);
    // A reindex notes every product of the store again.
    expect(await requestStoreReindex(client, store.storeId)).toBe(1);
    await indexEverything();
  });

  it('lists the admin’s products by the engine, and by the database when it is down', async () => {
    const store = await createCatalogStore();
    const tea = await addProduct(store, 'شاي أخضر');
    await addProduct(store, 'سكر');
    await indexEverything();
    const byEngine = await listProducts(
      client,
      store.owner,
      store.storeId,
      { search: 'اخضر' },
      search,
    );
    expect(byEngine.items.map((item) => item.id)).toEqual([tea]);
    const down = createProductSearch(createSearchEngine({ ...config, url: 'http://127.0.0.1:9' }));
    expect(await down.findProductIds(store.storeId, 'شاي', 'admin')).toBeNull();
    const byDatabase = await listProducts(
      client,
      store.owner,
      store.storeId,
      { search: 'شاي' },
      down,
    );
    expect(byDatabase.items.map((item) => item.id)).toEqual([tea]);
  });
});
