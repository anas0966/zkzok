// Collection filters and their counts against the real test database
// (docs/tasks/P3-05b-collection-filters.md): availability by stock and "sell when out", the
// price shown in a market, product types and option values; each group counted with the
// others applied; only published products, in the public store context.
import { randomUUID } from 'node:crypto';
import { runInPublicStoreContext } from '@zkzok/db';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createCollection,
  createProduct,
  findVisibleCollection,
  listPublishedProductFacets,
  listPublishedProducts,
  saveVariantMarketPrices,
  type ProductFilters,
  type ShownPriceMarket,
} from '../src/modules/catalog/index.ts';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
} from '../src/modules/inventory/index.ts';
import { createInventoryAccount } from './inventory-harness.ts';
import { client } from './store-harness.ts';

const JORDAN: ShownPriceMarket = { market: 'JO', currency: 'JOD', storeCurrency: 'JOD' };
const SAUDI_ARABIA: ShownPriceMarket = { market: 'SA', currency: 'SAR', storeCurrency: 'JOD' };

/**
 * A store with, tagged for one automated collection: a shirt (sizes S and M, M in stock, SAR
 * prices), a dress (M sells when out, L does not), a scarf (no options, out of stock), and a
 * draft shirt that must never be counted. A manual collection picks the dress and the draft.
 *
 * @returns The store, its collections' handles and product ids.
 */
async function createFilterShop() {
  const { owner, storeA: storeId, warehouseId } = await createInventoryAccount();
  const tag = `filters-${randomUUID().slice(0, 6)}`;
  const sizes = (values: string[]) => [{ name: 'المقاس', values }];
  const shirt = await createProduct(client, owner, storeId, {
    title: 'قميص',
    status: 'active',
    productType: 'قمصان',
    tags: [tag],
    options: sizes(['S', 'M']),
    variants: [
      { optionValues: ['S'], priceMinor: 20_000 },
      { optionValues: ['M'], priceMinor: 22_000 },
    ],
  });
  await saveVariantMarketPrices(
    client,
    owner,
    storeId,
    shirt.product.id,
    shirt.variants.map((variant, index) => ({
      variantId: variant.id,
      market: 'SA',
      priceMinor: 9_900 + index * 1_000,
    })),
  );
  await applyInventoryAdjustment(client, owner, storeId, {
    locationId: warehouseId,
    variantId: shirt.variants[1]?.id ?? '',
    delta: 2,
    reason: 'received',
  });
  const dress = await createProduct(client, owner, storeId, {
    title: 'فستان',
    status: 'active',
    productType: 'فساتين',
    tags: [tag],
    options: sizes(['M', 'L']),
    variants: [
      { optionValues: ['M'], priceMinor: 50_000, continueSellingWhenOutOfStock: true },
      { optionValues: ['L'], priceMinor: 52_000 },
    ],
  });
  const scarf = await createProduct(client, owner, storeId, {
    title: 'وشاح',
    status: 'active',
    productType: 'إكسسوارات',
    tags: [tag],
    variants: [{ priceMinor: 10_000 }],
  });
  const draft = await createProduct(client, owner, storeId, {
    title: 'قميص مسودة',
    productType: 'قمصان',
    tags: [tag],
    options: sizes(['M']),
    variants: [{ optionValues: ['M'], priceMinor: 1_000, trackQuantity: false }],
  });
  const tagged = await createCollection(client, owner, storeId, {
    title: 'الكل',
    kind: 'automated',
    conditions: [{ field: 'tag', operator: 'equals', value: tag }],
  });
  const picks = await createCollection(client, owner, storeId, {
    title: 'مختارات',
    kind: 'manual',
    productIds: [dress.product.id, draft.product.id],
  });
  return {
    storeId,
    tagged: tagged.collection.handle,
    picks: picks.collection.handle,
    titles: { shirt: shirt.product.title, dress: dress.product.title, scarf: scarf.product.title },
  };
}

let shop: Awaited<ReturnType<typeof createFilterShop>>;

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createFilterShop();
});

/**
 * Lists a collection's filtered products (titles, by title) and its counts, as a shopper.
 *
 * @param handle - The collection.
 * @param chosen - The filters.
 * @param market - The market of the shown price.
 * @returns The titles and the counts.
 */
function readFiltered(handle: string, chosen: ProductFilters, market: ShownPriceMarket = JORDAN) {
  return runInPublicStoreContext(client, shop.storeId, async (tx) => {
    const visible = await findVisibleCollection(tx, handle);
    if (!visible) throw new Error(handle);
    const { collection } = visible;
    const [list, facets] = await Promise.all([
      listPublishedProducts(tx, {
        collection,
        sortOrder: 'title_asc',
        filters: { chosen, market },
        offset: 0,
        limit: 24,
      }),
      listPublishedProductFacets(tx, {
        membership: { ...collection, collectionId: collection.id },
        filters: chosen,
        market,
      }),
    ]);
    return { titles: list.items.map((item) => item.title), total: list.total, facets };
  });
}

describe('collection filters', () => {
  it('counts each value of a published list, and bounds its shown price', async () => {
    const { titles, facets } = await readFiltered(shop.tagged, {});
    expect(titles).toEqual(['فستان', 'قميص', 'وشاح']);
    expect(facets).toEqual({
      // The shirt's M has stock, the dress's M sells when out; the scarf has neither.
      availability: { in: 2, out: 1 },
      price: { minMinor: 10_000, maxMinor: 50_000 },
      productTypes: [
        { value: 'إكسسوارات', count: 1 },
        { value: 'فساتين', count: 1 },
        { value: 'قمصان', count: 1 },
      ],
      // In the options' own order; the draft's M is not counted.
      options: [
        {
          name: 'المقاس',
          values: [
            { value: 'S', count: 1 },
            { value: 'M', count: 2 },
            { value: 'L', count: 1 },
          ],
        },
      ],
    });
  });

  it('joins groups with AND and values with OR, counting each group with the others applied', async () => {
    const { titles, facets } = await readFiltered(shop.tagged, {
      productTypes: ['قمصان', 'فساتين'],
      options: [{ name: 'المقاس', values: ['S'] }],
    });
    expect(titles).toEqual(['قميص']);
    // Types counted with the size filter (only the shirt has S); sizes with the type filter.
    expect(facets.productTypes).toEqual([{ value: 'قمصان', count: 1 }]);
    expect(facets.options[0]?.values).toEqual([
      { value: 'S', count: 1 },
      { value: 'M', count: 2 },
      { value: 'L', count: 1 },
    ]);
    expect(facets.availability).toEqual({ in: 1, out: 0 });
  });

  it('filters by availability, either way', async () => {
    expect((await readFiltered(shop.tagged, { availability: 'out' })).titles).toEqual(['وشاح']);
    expect((await readFiltered(shop.tagged, { availability: 'in' })).titles).toEqual([
      'فستان',
      'قميص',
    ]);
  });

  it('filters the price shown in the market, leaving out products shown in another currency', async () => {
    const jordan = await readFiltered(shop.tagged, {
      price: { minMinor: 15_000, maxMinor: 30_000 },
    });
    expect(jordan.titles).toEqual(['قميص']);
    // In Saudi Arabia the shirt shows SAR 9.900; the others show the store's JOD prices.
    const saudi = await readFiltered(shop.tagged, { price: { maxMinor: 10_000 } }, SAUDI_ARABIA);
    expect(saudi.titles).toEqual(['قميص']);
    expect(saudi.facets.price).toEqual({ minMinor: 9_900, maxMinor: 9_900 });
  });

  it('counts a manual collection’s published products only', async () => {
    const { titles, facets } = await readFiltered(shop.picks, {});
    expect(titles).toEqual(['فستان']);
    expect(facets.options[0]?.values).toEqual([
      { value: 'M', count: 1 },
      { value: 'L', count: 1 },
    ]);
  });
});
