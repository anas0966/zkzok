// A store's stock as its screens read it (docs/tasks/P2-08-inventory-screen.md): the
// inventory screen's cards and rows, products' stock, low-stock levels per variant, and the
// `inventory_stock` condition of automated collections.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createCollection,
  createProduct,
  listMatchingProducts,
} from '../src/modules/catalog/index.ts';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
  listLocationStock,
  listProductStock,
  listStoreStock,
  listStoreStockLocations,
} from '../src/modules/inventory/index.ts';
import { catchInventoryError, createInventoryAccount } from './inventory-harness.ts';
import { client } from './store-harness.ts';

beforeAll(() => {
  connectInventoryToCatalog();
});

// The inventory account, plus trousers in three sizes (M alerts at 2) and an untracked gift
// card in store A, with stock in the shared warehouse: S 10, M 2, L none; and store B's shirt
// holds 50 there, which store A must never see.
async function createStockedStore() {
  const account = await createInventoryAccount();
  const { owner, storeA, storeB, warehouseId, thirdPartyId } = account;
  const prefix = `TRS-${storeA.slice(0, 6)}`;
  const trousers = await createProduct(client, owner, storeA, {
    title: 'Wide Trousers',
    options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
    variants: [
      { optionValues: ['S'], sku: `${prefix}-S`, priceMinor: 30_000 },
      { optionValues: ['M'], sku: `${prefix}-M`, priceMinor: 30_000, lowStockThreshold: 2 },
      { optionValues: ['L'], sku: `${prefix}-L`, priceMinor: 30_000 },
    ],
  });
  const giftCard = await createProduct(client, owner, storeA, {
    title: 'Gift Card',
    variants: [{ priceMinor: 5_000, trackQuantity: false }],
  });
  const [small, medium, large] = trousers.variants.map((variant) => variant.id);
  const adjust = (storeId: string, variantId: string, delta: number, locationId = warehouseId) =>
    applyInventoryAdjustment(client, owner, storeId, {
      locationId,
      variantId,
      delta,
      reason: 'received',
    });
  await adjust(storeA, small ?? '', 10);
  await adjust(storeA, small ?? '', 4, thirdPartyId);
  await adjust(storeA, medium ?? '', 2);
  await adjust(storeB, account.variantB, 50);
  return {
    ...account,
    prefix,
    trousersId: trousers.product.id,
    giftCardId: giftCard.product.id,
    small: small ?? '',
    medium: medium ?? '',
    large: large ?? '',
  };
}

describe('the inventory screen', () => {
  it('shows the store’s locations with its own units, never another store’s', async () => {
    const { owner, storeA, warehouseId, thirdPartyId, storeB } = await createStockedStore();
    const cards = await listStoreStockLocations(client, owner, storeA);
    expect(
      cards.map((card) => [card.location.id, card.onHand, card.skuCount, card.otherStoreIds]),
    ).toEqual([
      [warehouseId, 12, 2, [storeB]],
      [thirdPartyId, 4, 1, []],
    ]);
  });

  it('lists tracked variants at a location with their status, filters and pages', async () => {
    const stocked = await createStockedStore();
    const { owner, storeA, warehouseId, prefix } = stocked;
    const list = (query: Partial<Parameters<typeof listStoreStock>[3]> = {}) =>
      listStoreStock(client, owner, storeA, { locationId: warehouseId, ...query });

    const all = await list();
    // The untracked gift card is left out; the shirt has no level here yet.
    expect(all.total).toBe(4);
    expect(all.rows.map((row) => [row.variant.sku, row.onHand, row.available, row.status])).toEqual(
      [
        [expect.stringMatching(/^INV-/u), 0, 0, 'out'],
        [`${prefix}-S`, 10, 10, 'in'],
        [`${prefix}-M`, 2, 2, 'low'],
        [`${prefix}-L`, 0, 0, 'out'],
      ],
    );
    expect(all.rows.every((row) => row.variant.productTitle !== 'Gift Card')).toBe(true);

    const skus = async (query: Partial<Parameters<typeof listStoreStock>[3]>) =>
      (await list(query)).rows.map((row) => row.variant.sku);
    expect(await skus({ status: 'low' })).toEqual([`${prefix}-M`]);
    expect(await skus({ lowOnly: true })).toHaveLength(3);
    expect(await skus({ search: `${prefix}-s` })).toEqual([`${prefix}-S`]);
    expect(await skus({ search: 'wide' })).toHaveLength(3);
    // `%` is matched literally, not as a wildcard.
    expect(await skus({ search: '%' })).toEqual([]);
    const page = await list({ limit: 2, offset: 2 });
    expect([page.total, page.rows.map((row) => row.variant.sku)]).toEqual([
      4,
      [`${prefix}-M`, `${prefix}-L`],
    ]);

    const picks = await createCollection(client, owner, storeA, {
      title: 'Picks',
      kind: 'manual',
      sortOrder: 'manual',
      productIds: [stocked.trousersId],
    });
    expect(await skus({ collectionId: picks.collection.id })).toHaveLength(3);
  });

  it('refuses a location the store does not hold stock in', async () => {
    const { owner, storeB, thirdPartyId } = await createStockedStore();
    const refused = await catchInventoryError(
      listStoreStock(client, owner, storeB, { locationId: thirdPartyId }),
    );
    expect([refused.code, refused.field]).toEqual(['VALIDATION', 'locationId']);
  });
});

describe('a location’s stock (screen 11)', () => {
  it('counts low stock per store and groups SKUs across stores', async () => {
    const stocked = await createStockedStore();
    const { owner, accountId, storeA, storeB, warehouseId, prefix } = stocked;
    const stock = await listLocationStock(client, owner, accountId, warehouseId);
    // Store A: M is low (2 of 2); S is fine; L and the shirt have no level here.
    expect(stock.stores).toEqual([
      { storeId: storeA, lowStockCount: 1 },
      { storeId: storeB, lowStockCount: 0 },
    ]);
    expect(stock.skus.map((row) => [row.sku, row.stores.map((store) => store.onHand)])).toEqual([
      [expect.stringMatching(/^INV-/u), [50]],
      [`${prefix}-M`, [2]],
      [`${prefix}-S`, [10]],
    ]);
    expect(stock.skus[0]?.stores[0]?.storeId).toBe(storeB);
  });
});

describe('products’ stock', () => {
  it('sums each product across locations, with each variant per location', async () => {
    const stocked = await createStockedStore();
    const { owner, storeA, warehouseId, thirdPartyId } = stocked;
    const [trousers, giftCard] = await listProductStock(client, owner, storeA, [
      stocked.trousersId,
      stocked.giftCardId,
    ]);
    expect(trousers).toMatchObject({
      tracked: true,
      available: 16,
      locationCount: 2,
      status: 'low',
    });
    const small = trousers?.variants.find((variant) => variant.variantId === stocked.small);
    expect(small?.levels.sort((a, b) => b.available - a.available)).toEqual([
      { locationId: warehouseId, available: 10 },
      { locationId: thirdPartyId, available: 4 },
    ]);
    expect(giftCard).toMatchObject({ tracked: false, available: 0, status: 'untracked' });
    // Another store's products are not seen.
    expect(await listProductStock(client, owner, stocked.storeB, [stocked.trousersId])).toEqual([]);
  });
});

describe('the inventory_stock condition', () => {
  it('matches products by their available stock in the store', async () => {
    const stocked = await createStockedStore();
    const { owner, storeA } = stocked;
    const matching = async (operator: string, value: string) =>
      (
        await listMatchingProducts(
          client,
          owner,
          storeA,
          {
            sortOrder: 'title_asc',
            conditions: [{ field: 'inventory_stock', operator, value }] as Parameters<
              typeof listMatchingProducts
            >[3]['conditions'],
          },
          50,
        )
      ).items.map((item) => item.title);
    expect(await matching('greater_than', '10')).toEqual(['Wide Trousers']);
    // The shirt and the gift card hold nothing in store A (store B's 50 do not count).
    expect(await matching('equals', '0')).toEqual(['Gift Card', 'Linen Shirt']);
    expect(await matching('less_than', '20')).toEqual([
      'Gift Card',
      'Linen Shirt',
      'Wide Trousers',
    ]);
  });
});
