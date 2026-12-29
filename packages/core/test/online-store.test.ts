// The online store's public reads against the real test database
// (docs/tasks/P3-03-public-store-reads.md): what the public context can see (published only,
// one store, no private table, no write), and the reads the storefront gets: the store,
// product cards, a product page, collections.
import { randomUUID } from 'node:crypto';
import { runInPublicStoreContext, runInTenantContext } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import { auditEvents } from '../src/modules/audit/index.ts';
import {
  collections,
  createCollection,
  createProduct,
  productVariants,
  products,
  saveProductTranslation,
  saveVariantMarketPrices,
  setProductMedia,
} from '../src/modules/catalog/index.ts';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
  inventoryMovements,
  locations,
} from '../src/modules/inventory/index.ts';
import { mediaAssets } from '../src/modules/media/index.ts';
import {
  findOnlineStoreCollection,
  findOnlineStoreProduct,
  listOnlineStoreVariants,
  listOnlineStoreCollections,
  listOnlineStoreProducts,
  OnlineStoreError,
  readOnlineStore,
} from '../src/modules/online-store/index.ts';
import { archiveStore, createStore, stores } from '../src/modules/stores/index.ts';
import { createInventoryAccount } from './inventory-harness.ts';
import { addReadyImage, imgproxy } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const dependencies = { database: client, urls: imgproxy };

/**
 * A store (Arabic first, English too; JOD; markets Jordan then Saudi Arabia) selling a shirt
 * in two colours (SAR prices for Saudi Arabia, an English translation, an image, stock for
 * Blue only), an untracked gift card, and products that must never show: a draft (with its
 * own image), one scheduled for next year, an archived one. Two collections show, two do
 * not. A second store of the account sells its own product.
 *
 * @returns The store, its products and collections, and the account around them.
 */
async function createShop() {
  const account = await createInventoryAccount();
  const { owner, storeA: storeId, storeB, warehouseId } = account;
  const tag = randomUUID().slice(0, 6);
  const shirt = await createProduct(client, owner, storeId, {
    title: 'قميص كتان',
    descriptionHtml: '<p>كتان ناعم</p>',
    status: 'active',
    vendor: 'Atelier',
    tags: ['linen'],
    options: [{ name: 'اللون', values: ['أزرق', 'أبيض'] }],
    variants: [
      { optionValues: ['أزرق'], sku: `${tag}-B`, priceMinor: 25_000, costMinor: 9_000 },
      {
        optionValues: ['أبيض'],
        sku: `${tag}-W`,
        priceMinor: 27_500,
        compareAtPriceMinor: 30_000,
      },
    ],
  });
  const [blue, white] = shirt.variants;
  const color = shirt.options[0];
  await saveProductTranslation(client, owner, storeId, shirt.product.id, {
    locale: 'en',
    title: 'Linen Shirt',
    options: color ? { [color.id]: { name: 'Colour', values: { أزرق: 'Blue' } } } : {},
  });
  await saveVariantMarketPrices(client, owner, storeId, shirt.product.id, [
    { variantId: blue?.id ?? '', market: 'SA', priceMinor: 9_900 },
    { variantId: white?.id ?? '', market: 'SA', priceMinor: 10_900, compareAtPriceMinor: 12_900 },
  ]);
  const shirtImage = await addReadyImage(storeId, 'قميص أزرق');
  await setProductMedia(client, owner, storeId, shirt.product.id, [
    { mediaId: shirtImage, alt: 'قميص أزرق' },
  ]);
  await applyInventoryAdjustment(client, owner, storeId, {
    locationId: warehouseId,
    variantId: blue?.id ?? '',
    delta: 3,
    reason: 'received',
  });
  const giftCard = await createProduct(client, owner, storeId, {
    title: 'بطاقة هدية',
    status: 'active',
    variants: [{ priceMinor: 5_000, trackQuantity: false }],
  });
  const draft = await createProduct(client, owner, storeId, {
    title: 'قميص مسودة',
    variants: [{ priceMinor: 1_000 }],
  });
  const draftImage = await addReadyImage(storeId, 'مسودة');
  await setProductMedia(client, owner, storeId, draft.product.id, [{ mediaId: draftImage }]);
  const scheduled = await createProduct(client, owner, storeId, {
    title: 'قميص قادم',
    status: 'active',
    publishAt: new Date(Date.now() + 365 * 24 * 3_600_000).toISOString(),
    variants: [{ priceMinor: 1_000 }],
  });
  const archived = await createProduct(client, owner, storeId, {
    title: 'قميص قديم',
    status: 'archived',
    variants: [{ priceMinor: 1_000 }],
  });
  const picks = await createCollection(client, owner, storeId, {
    title: 'مختارات',
    kind: 'manual',
    sortOrder: 'manual',
    productIds: [giftCard.product.id, draft.product.id, shirt.product.id],
  });
  const linen = await createCollection(client, owner, storeId, {
    title: 'كتان',
    kind: 'automated',
    conditions: [{ field: 'tag', operator: 'equals', value: 'linen' }],
  });
  await createCollection(client, owner, storeId, {
    title: 'مخفية',
    kind: 'manual',
    published: false,
    productIds: [shirt.product.id],
  });
  await createCollection(client, owner, storeId, {
    title: 'لاحقًا',
    kind: 'manual',
    publishAt: new Date(Date.now() + 365 * 24 * 3_600_000).toISOString(),
    productIds: [shirt.product.id],
  });
  await createProduct(client, owner, storeB, {
    title: 'منتج متجر آخر',
    status: 'active',
    variants: [{ priceMinor: 1_000 }],
  });
  return {
    ...account,
    storeId,
    shirt,
    blue: blue?.id ?? '',
    white: white?.id ?? '',
    giftCard: giftCard.product.id,
    hidden: [draft.product.id, scheduled.product.id, archived.product.id],
    shirtImage,
    draftImage,
    picks: picks.collection.handle,
    linen: linen.collection.handle,
  };
}

let shop: Awaited<ReturnType<typeof createShop>>;

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createShop();
});

describe('the public store context', () => {
  it('shows only published products, their rows and images, of this store', async () => {
    const seen = await runInPublicStoreContext(client, shop.storeId, async (tx) => ({
      products: (await tx.select({ id: products.id }).from(products)).map((row) => row.id),
      variants: (
        await tx.select({ productId: productVariants.productId }).from(productVariants)
      ).map((row) => row.productId),
      media: (await tx.select({ id: mediaAssets.id }).from(mediaAssets)).map((row) => row.id),
      collections: (await tx.select({ title: collections.title }).from(collections))
        .map((row) => row.title)
        .sort(),
      stores: (await tx.select({ id: stores.id }).from(stores)).map((row) => row.id),
    }));
    expect(seen.products.sort()).toEqual([shop.shirt.product.id, shop.giftCard].sort());
    expect([...new Set(seen.variants)].sort()).toEqual(seen.products.sort());
    expect(seen.media).toEqual([shop.shirtImage]);
    expect(seen.collections).toEqual(['كتان', 'مختارات'].sort());
    expect(seen.stores).toEqual([shop.storeId]);
  });

  it('shows nothing of the private tables', async () => {
    const counts = await runInPublicStoreContext(client, shop.storeId, async (tx) => {
      const total = async (table: PgTable) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${table}`))[0]?.n;
      return Promise.all([
        total(locations),
        total(inventoryMovements),
        total(auditEvents),
        total(accountMembers),
      ]);
    });
    expect(counts).toEqual([0, 0, 0, 0]);
  });

  it('refuses writes', async () => {
    await expect(
      runInPublicStoreContext(client, shop.storeId, (tx) =>
        tx
          .update(products)
          .set({ title: 'hacked' })
          .where(sql`true`),
      ),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
  });
});

describe('readOnlineStore', () => {
  it('reads the store in the language and market asked, else its defaults', async () => {
    expect(await readOnlineStore(dependencies, shop.storeId)).toMatchObject({
      id: shop.storeId,
      name: 'Urban Threads',
      locale: 'ar',
      locales: ['ar', 'en'],
      defaultLocale: 'ar',
      market: { country: 'JO', currency: 'JOD' },
      markets: [
        { country: 'JO', currency: 'JOD' },
        { country: 'SA', currency: 'SAR' },
      ],
    });
    expect(
      await readOnlineStore(dependencies, shop.storeId, { locale: 'en', market: 'SA' }),
    ).toMatchObject({ locale: 'en', market: { country: 'SA', currency: 'SAR' } });
    expect(
      await readOnlineStore(dependencies, shop.storeId, { locale: 'fr', market: 'US' }),
    ).toMatchObject({ locale: 'ar', market: { country: 'JO' } });
  });

  it('has no public store while it is set up or once archived', async () => {
    const owner = randomUUID();
    const inSetup = await createStore(client, owner, {
      name: 'Not yet',
      subdomain: `setup-${randomUUID().slice(0, 8)}`,
      industry: 'fashion',
      country: 'JO',
      sellingStage: 'starting',
    });
    expect(await readOnlineStore(dependencies, inSetup.id)).toBeNull();
    const archived = await createCatalogStore();
    await archiveStore(client, archived.owner, archived.storeId);
    expect(await readOnlineStore(dependencies, archived.storeId)).toBeNull();
    expect(await readOnlineStore(dependencies, randomUUID())).toBeNull();
  });

  it('refuses a malformed store id or choice', async () => {
    for (const [storeId, choice, field] of [
      ['nope', {}, 'storeId'],
      [shop.storeId, { locale: 'x'.repeat(50) }, 'locale'],
    ] as const) {
      const error = await readOnlineStore(dependencies, storeId, choice).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(OnlineStoreError);
      expect((error as OnlineStoreError).field).toBe(field);
    }
  });
});

describe('listOnlineStoreProducts', () => {
  it('lists published products as cards, priced in the market, with availability', async () => {
    const page = await listOnlineStoreProducts(dependencies, shop.storeId, { sort: 'title_asc' });
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 24, pageCount: 1 });
    expect(page?.items.map((item) => [item.title, item.available, item.price])).toEqual([
      [
        'بطاقة هدية',
        true,
        {
          min: { amountMinor: 5_000, currency: 'JOD' },
          max: { amountMinor: 5_000, currency: 'JOD' },
          compareAt: null,
        },
      ],
      [
        'قميص كتان',
        true,
        {
          min: { amountMinor: 25_000, currency: 'JOD' },
          max: { amountMinor: 27_500, currency: 'JOD' },
          compareAt: null,
        },
      ],
    ]);
    const shirt = page?.items[1];
    expect(shirt?.image?.alt).toBe('قميص أزرق');
    expect(shirt?.image?.srcset.avif).toMatch(/ 256w, .* 2048w$/u);

    const saudi = await listOnlineStoreProducts(dependencies, shop.storeId, {
      market: 'SA',
      locale: 'en',
      q: 'قميص',
    });
    expect(
      saudi?.items.map((item) => [item.title, item.price?.min, item.price?.compareAt]),
    ).toEqual([['Linen Shirt', { amountMinor: 9_900, currency: 'SAR' }, null]]);
  });

  it('finds by Arabic search with spelling folded, in either language’s title', async () => {
    const titles = async (q: string) =>
      (await listOnlineStoreProducts(dependencies, shop.storeId, { q }))?.items.map(
        (item) => item.handle,
      );
    expect(await titles('قميص كتان')).toEqual([shop.shirt.product.handle]);
    expect(await titles('linen')).toEqual([shop.shirt.product.handle]);
    expect(await titles('مسودة')).toEqual([]);
  });

  it('orders a search by the engine’s relevance, and still hides what is not published', async () => {
    // The engine (P5-11) ranks the gift card first and even names a draft: the database
    // keeps its order, and drops the draft.
    const asked: string[] = [];
    const productSearch = {
      findProductIds: (_storeId: string, text: string) => {
        asked.push(text);
        return Promise.resolve([shop.giftCard, ...shop.hidden, shop.shirt.product.id]);
      },
    };
    const ranked = await listOnlineStoreProducts({ ...dependencies, productSearch }, shop.storeId, {
      q: 'هدية',
    });
    expect(ranked?.items.map((item) => item.id)).toEqual([shop.giftCard, shop.shirt.product.id]);
    expect(ranked?.total).toBe(2);
    expect(asked).toEqual(['هدية']);
    // An order asked is kept among the engine's products.
    const byTitle = await listOnlineStoreProducts(
      { ...dependencies, productSearch },
      shop.storeId,
      {
        q: 'هدية',
        sort: 'title_asc',
      },
    );
    expect(byTitle?.items.map((item) => item.id).sort()).toEqual(
      [shop.giftCard, shop.shirt.product.id].sort(),
    );
    // Without an answer, the database searches.
    const fallback = await listOnlineStoreProducts(
      { ...dependencies, productSearch: { findProductIds: () => Promise.resolve(null) } },
      shop.storeId,
      { q: 'قميص كتان' },
    );
    expect(fallback?.items.map((item) => item.id)).toEqual([shop.shirt.product.id]);
  });

  it('pages, and refuses pages that are too large', async () => {
    const first = await listOnlineStoreProducts(dependencies, shop.storeId, { pageSize: 1 });
    const second = await listOnlineStoreProducts(dependencies, shop.storeId, {
      pageSize: 1,
      page: 2,
    });
    expect([first?.pageCount, first?.items.length, second?.items.length]).toEqual([2, 1, 1]);
    expect(first?.items[0]?.id).not.toBe(second?.items[0]?.id);
    const refused = await listOnlineStoreProducts(dependencies, shop.storeId, {
      pageSize: 500,
    }).catch((e: unknown) => e);
    expect((refused as OnlineStoreError).field).toBe('pageSize');
  });
});

describe('findOnlineStoreProduct', () => {
  it('reads a product page in the shopper’s language and market, without internal fields', async () => {
    const product = await findOnlineStoreProduct(
      dependencies,
      shop.storeId,
      shop.shirt.product.handle,
      { locale: 'en', market: 'SA' },
    );
    expect(product).toMatchObject({
      title: 'Linen Shirt',
      // Not translated: the store's own description.
      descriptionHtml: '<p>كتان ناعم</p>',
      vendor: 'Atelier',
      seo: { title: 'Linen Shirt' },
      options: [
        {
          name: 'Colour',
          values: [
            { value: 'أزرق', label: 'Blue' },
            { value: 'أبيض', label: 'أبيض' },
          ],
        },
      ],
      available: true,
    });
    expect(
      product?.variants.map((variant) => [variant.title, variant.available, variant.price]),
    ).toEqual([
      ['Blue', true, { amount: { amountMinor: 9_900, currency: 'SAR' }, compareAt: null }],
      [
        'أبيض',
        false,
        {
          amount: { amountMinor: 10_900, currency: 'SAR' },
          compareAt: { amountMinor: 12_900, currency: 'SAR' },
        },
      ],
    ]);
    expect(product?.images.map((image) => [image.id, image.alt])).toEqual([
      [shop.shirtImage, 'قميص أزرق'],
    ]);
    const json = JSON.stringify(product);
    for (const internal of [
      'costMinor',
      'hsCode',
      'createdBy',
      'storageKey',
      'onHand',
      'weightGrams',
    ]) {
      expect(json).not.toContain(internal);
    }
  });

  it('has no page for a product that is not on sale, or another store’s', async () => {
    const { product } = await createProduct(client, shop.owner, shop.storeB, {
      title: 'Elsewhere',
      status: 'active',
      variants: [{ priceMinor: 1 }],
    });
    for (const handle of ['qamis-musawwada', product.handle, 'nothing-here']) {
      expect(await findOnlineStoreProduct(dependencies, shop.storeId, handle)).toBeNull();
    }
    const handles = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.select({ id: products.id, handle: products.handle }).from(products),
    );
    for (const hidden of shop.hidden) {
      const handle = handles.find((row) => row.id === hidden)?.handle ?? '';
      expect(await findOnlineStoreProduct(dependencies, shop.storeId, handle)).toBeNull();
    }
  });
});

describe('listOnlineStoreVariants', () => {
  it('reads variants for a cart in the shopper’s language and market, in the order asked', async () => {
    const found = await listOnlineStoreVariants(
      dependencies,
      shop.storeId,
      [shop.white, randomUUID(), shop.blue],
      { locale: 'en', market: 'SA' },
    );
    expect(found).toMatchObject({
      market: { country: 'SA', currency: 'SAR' },
      storeCurrency: 'JOD',
    });
    const variants = found?.variants ?? [];
    expect(
      variants.map((variant) => [
        variant.id,
        variant.productTitle,
        variant.title,
        variant.price.amount,
        variant.available,
        variant.availableUnits,
      ]),
    ).toEqual([
      [shop.white, 'Linen Shirt', 'أبيض', { amountMinor: 10_900, currency: 'SAR' }, false, 0],
      [shop.blue, 'Linen Shirt', 'Blue', { amountMinor: 9_900, currency: 'SAR' }, true, 3],
    ]);
    expect(variants[0]).toMatchObject({
      productId: shop.shirt.product.id,
      productHandle: shop.shirt.product.handle,
      image: { id: shop.shirtImage },
    });
  });

  it('counts no units for a variant that does not track them, and leaves out hidden ones', async () => {
    const rows = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .select({ id: productVariants.id, productId: productVariants.productId })
        .from(productVariants),
    );
    const giftCard = rows.find((row) => row.productId === shop.giftCard)?.id ?? '';
    const hidden = rows.filter((row) => shop.hidden.includes(row.productId)).map((row) => row.id);
    const variants =
      (await listOnlineStoreVariants(dependencies, shop.storeId, [giftCard, ...hidden]))
        ?.variants ?? [];
    expect(
      variants.map((variant) => [variant.id, variant.available, variant.availableUnits]),
    ).toEqual([[giftCard, true, null]]);
    expect((await listOnlineStoreVariants(dependencies, shop.storeId, []))?.variants).toEqual([]);
    expect(await listOnlineStoreVariants(dependencies, randomUUID(), [giftCard])).toBeNull();
  });
});

describe('collections', () => {
  it('lists only the visible collections', async () => {
    const listed = await listOnlineStoreCollections(dependencies, shop.storeId);
    expect(listed?.map((collection) => collection.title).sort()).toEqual(
      ['كتان', 'مختارات'].sort(),
    );
  });

  it('reads a collection page with its published products in its order', async () => {
    const picks = await findOnlineStoreCollection(dependencies, shop.storeId, shop.picks);
    expect(picks?.collection.title).toBe('مختارات');
    expect(picks?.products.items.map((item) => item.id)).toEqual([
      shop.giftCard,
      shop.shirt.product.id,
    ]);
    expect(picks?.products.total).toBe(2);
    const linen = await findOnlineStoreCollection(dependencies, shop.storeId, shop.linen);
    expect(linen?.products.items.map((item) => item.id)).toEqual([shop.shirt.product.id]);
    const byPrice = await findOnlineStoreCollection(dependencies, shop.storeId, shop.picks, {
      sort: 'price_desc',
    });
    expect(byPrice?.products.items.map((item) => item.id)).toEqual([
      shop.shirt.product.id,
      shop.giftCard,
    ]);
    expect(await findOnlineStoreCollection(dependencies, shop.storeId, 'mukhfiya')).toBeNull();
  });

  it('filters a collection and counts its values in the shopper’s language (P3-05b)', async () => {
    const linen = await findOnlineStoreCollection(dependencies, shop.storeId, shop.linen, {
      locale: 'en',
      'filter.option.اللون': 'أزرق',
      'filter.availability': 'in',
    });
    expect(linen?.products.items.map((item) => item.id)).toEqual([shop.shirt.product.id]);
    expect(linen?.facets.options).toEqual([
      {
        name: 'اللون',
        label: 'Colour',
        values: [
          { value: 'أزرق', label: 'Blue', count: 1, selected: true },
          { value: 'أبيض', label: 'أبيض', count: 1, selected: false },
        ],
      },
    ]);
    expect(linen?.facets.activeCount).toBe(2);
    // In Saudi Arabia the shirt shows SAR prices: the bounds are its SAR prices.
    const saudi = await findOnlineStoreCollection(dependencies, shop.storeId, shop.linen, {
      market: 'SA',
      'filter.price.max': '5',
    });
    expect(saudi?.products.total).toBe(0);
    expect(saudi?.facets.price).toMatchObject({
      currency: 'SAR',
      min: { amountMinor: 9_900, currency: 'SAR' },
      chosenMax: '5',
    });
    await expect(
      findOnlineStoreCollection(dependencies, shop.storeId, shop.linen, {
        'filter.price.min': 'ten',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'filter.price.min' });
  });
});
