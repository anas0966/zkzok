// The cart against the real test database (docs/tasks/P4-04-cart.md, P4-04a): a shopper's
// cart is created by its first line and found by its token only, in its store; quantities
// stay within what is on sale; prices follow the shopper's market; the note follows the
// checkout settings; shipping is estimated from the store's zones.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CartError,
  addCartLine,
  carts,
  listCartShippingRates,
  readCart,
  saveCartNote,
  updateCartLineQuantity,
} from '../src/modules/cart/index.ts';
import { createProduct, saveVariantMarketPrices } from '../src/modules/catalog/index.ts';
import { saveStoreCheckoutSettings } from '../src/modules/checkout/index.ts';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
} from '../src/modules/inventory/index.ts';
import { saveShippingZone } from '../src/modules/shipping/index.ts';
import { createInventoryAccount } from './inventory-harness.ts';
import { imgproxy } from './media-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

const dependencies = { database: client, urls: imgproxy };

/**
 * Runs a call and returns the refusal's code and field.
 *
 * @param work - The call.
 * @returns The code and field.
 */
async function catchCartError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CartError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a CartError');
}

/**
 * A store selling a shirt with 3 units in stock (25 JOD, 99 SAR), a gift card sold without
 * counting (5 JOD), and a draft; free shipping in Jordan over 50 JOD.
 *
 * @returns The store and its variants.
 */
async function createCartShop() {
  const { owner, storeA: storeId, warehouseId } = await createInventoryAccount();
  const shirt = await createProduct(client, owner, storeId, {
    title: 'Shirt',
    status: 'active',
    options: [{ name: 'Size', values: ['M'] }],
    variants: [{ optionValues: ['M'], priceMinor: 25_000 }],
  });
  const shirtId = shirt.variants[0]?.id ?? '';
  await saveVariantMarketPrices(client, owner, storeId, shirt.product.id, [
    { variantId: shirtId, market: 'SA', priceMinor: 9_900 },
  ]);
  await applyInventoryAdjustment(client, owner, storeId, {
    locationId: warehouseId,
    variantId: shirtId,
    delta: 3,
    reason: 'received',
  });
  const card = await createProduct(client, owner, storeId, {
    title: 'Gift card',
    status: 'active',
    variants: [{ priceMinor: 5_000, trackQuantity: false }],
  });
  const draft = await createProduct(client, owner, storeId, {
    title: 'Draft',
    variants: [{ priceMinor: 1_000, trackQuantity: false }],
  });
  await saveShippingZone(client, owner, storeId, null, {
    name: 'Jordan',
    countries: ['JO'],
    rates: [
      { name: 'Standard', minDays: 2, maxDays: 3, price: 3_000 },
      { name: 'Express', price: 7_000, regions: ['JO-AM'] },
      { name: 'Free', price: 0, minSubtotal: 50_000 },
    ],
  });
  return {
    owner,
    storeId,
    shirt: shirtId,
    card: card.variants[0]?.id ?? '',
    draft: draft.variants[0]?.id ?? '',
  };
}

let shop: Awaited<ReturnType<typeof createCartShop>>;

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createCartShop();
});

describe('the cart', () => {
  it('starts empty, is created by its first line, and is found by its token', async () => {
    const empty = await readCart(dependencies, shop.storeId, null);
    expect(empty).toMatchObject({
      lines: [],
      itemCount: 0,
      subtotal: { amountMinor: 0, currency: 'JOD' },
    });
    const added = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.shirt,
      quantity: 2,
    });
    expect(added.token).toEqual(expect.any(String));
    expect(added.added).toEqual({ variantId: shop.shirt, quantity: 2, adjusted: false });
    expect(added.cart).toMatchObject({
      itemCount: 2,
      subtotal: { amountMinor: 50_000, currency: 'JOD' },
      lines: [{ variantId: shop.shirt, productTitle: 'Shirt', title: 'M', quantity: 2 }],
      freeShipping: { thresholdMinor: 50_000, remainingMinor: 0 },
    });
    const token = added.token ?? '';
    // A second line goes into the same cart, and no new token is given.
    const second = await addCartLine(dependencies, shop.storeId, token, {
      variantId: shop.card,
      quantity: 1,
    });
    expect(second.token).toBeNull();
    expect((await readCart(dependencies, shop.storeId, token)).itemCount).toBe(3);
    // Only its fingerprint is kept.
    const rows = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.select().from(carts),
    );
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('keeps quantities within what is on sale, and refuses what is not', async () => {
    const { token } = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.shirt,
      quantity: 2,
    });
    const more = await addCartLine(dependencies, shop.storeId, token, {
      variantId: shop.shirt,
      quantity: 5,
    });
    expect(more.added).toEqual({ variantId: shop.shirt, quantity: 1, adjusted: true });
    expect(more.cart.lines[0]?.quantity).toBe(3);
    expect(
      (await updateCartLineQuantity(dependencies, shop.storeId, token ?? '', shop.shirt, 50))
        .lines[0]?.quantity,
    ).toBe(3);
    expect(
      await catchCartError(
        addCartLine(dependencies, shop.storeId, token, { variantId: shop.draft, quantity: 1 }),
      ),
    ).toEqual(['NOT_FOUND', 'variantId']);
    expect(
      await catchCartError(
        addCartLine(dependencies, shop.storeId, token, { variantId: shop.card, quantity: 0 }),
      ),
    ).toEqual(['VALIDATION', 'quantity']);
    // 0 removes the line.
    const removed = await updateCartLineQuantity(
      dependencies,
      shop.storeId,
      token ?? '',
      shop.shirt,
      0,
    );
    expect(removed.lines).toEqual([]);
  });

  it('prices the cart in the shopper’s market', async () => {
    const { token } = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.shirt,
      quantity: 1,
    });
    const saudi = await readCart(dependencies, shop.storeId, token, { market: 'SA' });
    expect(saudi.subtotal).toEqual({ amountMinor: 9_900, currency: 'SAR' });
    // Shipping amounts are in the store's currency: no free-shipping bar in another one.
    expect(saudi.freeShipping).toBeNull();
  });

  it('keeps a note only while the checkout asks for one', async () => {
    const { token } = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.card,
      quantity: 1,
    });
    const noted = await saveCartNote(dependencies, shop.storeId, token ?? '', ' Ring twice ');
    expect(noted).toMatchObject({ note: 'Ring twice', noteEnabled: true });
    expect(
      await catchCartError(saveCartNote(dependencies, shop.storeId, token ?? '', 'x'.repeat(501))),
    ).toEqual(['VALIDATION', 'note']);
    await saveStoreCheckoutSettings(client, shop.owner, shop.storeId, { orderNotes: false });
    try {
      expect(await readCart(dependencies, shop.storeId, token)).toMatchObject({
        note: null,
        noteEnabled: false,
      });
      expect(
        await catchCartError(saveCartNote(dependencies, shop.storeId, token ?? '', 'Hi')),
      ).toEqual(['VALIDATION', 'note']);
    } finally {
      await saveStoreCheckoutSettings(client, shop.owner, shop.storeId, { orderNotes: true });
    }
  });

  it('estimates shipping for a country and governorate from the cart’s value', async () => {
    const { token } = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.shirt,
      quantity: 1,
    });
    const amman = await listCartShippingRates(dependencies, shop.storeId, token, {
      country: 'JO',
      region: 'JO-AM',
    });
    expect(amman.rates.map((rate) => [rate.name, rate.price])).toEqual([
      ['Standard', { amountMinor: 3_000, currency: 'JOD' }],
      ['Express', { amountMinor: 7_000, currency: 'JOD' }],
    ]);
    const irbid = await listCartShippingRates(dependencies, shop.storeId, token, {
      country: 'JO',
      region: 'JO-IR',
    });
    expect(irbid.rates.map((rate) => rate.name)).toEqual(['Standard']);
    expect(
      (
        await listCartShippingRates(dependencies, shop.storeId, token, {
          country: 'EG',
          region: null,
        })
      ).shipsThere,
    ).toBe(false);
  });

  it('never opens a cart with another token or in another store', async () => {
    const { token } = await addCartLine(dependencies, shop.storeId, null, {
      variantId: shop.card,
      quantity: 1,
    });
    const other = await createCatalogStore();
    expect((await readCart(dependencies, other.storeId, token)).lines).toEqual([]);
    expect((await readCart(dependencies, shop.storeId, 'x'.repeat(43))).lines).toEqual([]);
    expect(
      await catchCartError(
        updateCartLineQuantity(dependencies, other.storeId, token ?? '', shop.card, 2),
      ),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(await catchCartError(readCart(dependencies, randomUUID(), token))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
  });
});
