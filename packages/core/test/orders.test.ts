// The checkout and its orders against the real test database (docs/tasks/P4-05-checkout.md,
// P4-05a): the quote, placing an order once per key with its stock reserved and its amounts
// fixed, the cash-on-delivery code (limits, tries, expiry), the order's page by its token,
// and the refusals: another currency, sold-out stock, a rate or payment not offered there.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { readCart } from '../src/modules/cart/index.ts';
import { productVariants, products } from '../src/modules/catalog/index.ts';
import { saveStoreCheckoutSettings } from '../src/modules/checkout/index.ts';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
} from '../src/modules/inventory/index.ts';
import {
  confirmOrderWithCode,
  orderConfirmationCodes,
  orders,
  createOrder,
  calculateCheckoutQuote,
  readOrderByTrackingToken,
  sendOrderConfirmationCode,
  type PlaceOrderInput,
} from '../src/modules/orders/index.ts';
import { createInventoryAccount } from './inventory-harness.ts';
import {
  IBAN,
  ORDER_DEPS as deps,
  PHONE_MASK,
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  readLastCode,
  readShopShirtReserved,
  type OrderShop,
} from './order-harness.ts';
import { client } from './store-harness.ts';

let shop: OrderShop;

/**
 * Fills a cart in the test's shop.
 *
 * @param lines - Variants and units.
 * @returns The cart's token.
 */
function fillCart(lines: readonly [string, number][]): Promise<string> {
  return fillShopCart(shop, lines);
}

/**
 * Builds an order's input in the test's shop, changed per test.
 *
 * @param change - What the test changes.
 * @returns The input.
 */
function buildOrderInput(change: Partial<PlaceOrderInput> = {}): PlaceOrderInput {
  return buildShopOrderInput(shop, change);
}

/**
 * Reads the shirt's reserved units in the test's shop.
 *
 * @returns The reserved units.
 */
function readShirtReserved(): Promise<number> {
  return readShopShirtReserved(shop);
}

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createOrderShop();
});

describe('calculateCheckoutQuote', () => {
  it('offers the rates and ways to pay there, and totals with the tax included', async () => {
    const token = await fillCart([[shop.shirt, 2]]);
    const quote = await calculateCheckoutQuote(deps, shop.storeId, token, {
      country: 'JO',
      region: 'JO-AM',
    });
    expect(quote).toMatchObject({
      blocked: null,
      currency: 'JOD',
      shipsThere: true,
      rates: [{ id: shop.rateId, name: 'Standard', price: 3_000 }],
      rateId: shop.rateId,
      payments: [
        { method: 'cod', fee: 2_000 },
        { method: 'bank_transfer', fee: 0 },
      ],
      paymentMethod: 'cod',
      form: { countries: ['JO'], codConfirmation: true },
      // 50 + 3 + 2 = 55 JOD, of which 16% GST: 55 × 16/116 = 7.586.
      totals: { subtotal: 50_000, shipping: 3_000, codFee: 2_000, tax: 7_586, total: 55_000 },
    });
    const transfer = await calculateCheckoutQuote(deps, shop.storeId, token, {
      country: 'JO',
      region: 'JO-AM',
      paymentMethod: 'bank_transfer',
    });
    expect(transfer.totals).toMatchObject({ codFee: 0, total: 53_000 });
  });

  it('ships nowhere outside its markets, and blocks a market paying in another currency', async () => {
    const token = await fillCart([[shop.card, 1]]);
    expect(
      await calculateCheckoutQuote(deps, shop.storeId, token, { country: 'EG' }),
    ).toMatchObject({
      shipsThere: false,
      rates: [],
      totals: null,
    });
    const saudi = await calculateCheckoutQuote(
      deps,
      shop.storeId,
      token,
      { country: 'JO', region: 'JO-AM' },
      { market: 'SA' },
    );
    expect(saudi).toMatchObject({ blocked: 'currency', totals: null });
    expect(await calculateCheckoutQuote(deps, shop.storeId, null, { country: 'JO' })).toMatchObject(
      {
        blocked: 'emptyCart',
      },
    );
  });
});

describe('createOrder', () => {
  it('places a cash-on-delivery order once, reserves its stock and sends its code', async () => {
    const token = await fillCart([
      [shop.shirt, 1],
      [shop.card, 2],
    ]);
    const before = await readShirtReserved();
    const input = buildOrderInput();
    const placed = await createOrder(deps, shop.storeId, token, input);
    expect(placed).toMatchObject({
      status: 'unconfirmed',
      confirmation: { recipientMask: PHONE_MASK, delivered: true },
    });
    expect(placed.trackingToken).toMatch(/^[\w-]{43}$/u);
    expect(await readShirtReserved()).toBe(before + 1);
    expect(readLastCode()).toMatch(/^\d{6}$/u);
    // The cart is gone; the same key answers the same order without a second one.
    expect((await readCart(deps, shop.storeId, token)).itemCount).toBe(0);
    const again = await createOrder(deps, shop.storeId, token, input);
    expect(again).toMatchObject({ orderId: placed.orderId, number: placed.number });
    expect(await readShirtReserved()).toBe(before + 1);
    // Only fingerprints are kept: no token and no code.
    const rows = await runInTenantContext(client, { storeId: shop.storeId }, async (tx) => [
      await tx.select().from(orders).where(eq(orders.id, placed.orderId)),
      await tx.select().from(orderConfirmationCodes),
    ]);
    expect(JSON.stringify(rows)).not.toContain(placed.trackingToken);
    expect(JSON.stringify(rows)).not.toContain(`"${readLastCode()}"`);
  });

  it('keeps the order as sold when the catalog changes after it (P4-12)', async () => {
    const token = await fillCart([[shop.card, 1]]);
    const placed = await createOrder(deps, shop.storeId, token, buildOrderInput());
    const before = await readOrderByTrackingToken(deps, shop.storeId, placed.trackingToken);
    /**
     * Sets the gift card's price and its product's title, as the catalog would.
     *
     * @param price - The price (minor units), or `null` to keep it.
     * @param title - The title, or `null` to keep it.
     * @returns The price and title before.
     */
    const changeCard = (price: number | null, title: string | null) =>
      runInTenantContext(client, { storeId: shop.storeId }, async (tx) => {
        const [found] = await tx
          .select({
            price: productVariants.priceMinor,
            productId: products.id,
            title: products.title,
          })
          .from(productVariants)
          .innerJoin(products, eq(products.id, productVariants.productId))
          .where(eq(productVariants.id, shop.card));
        if (!found) throw new Error('no gift card');
        if (price !== null) {
          await tx
            .update(productVariants)
            .set({ priceMinor: price })
            .where(eq(productVariants.id, shop.card));
        }
        if (title !== null) {
          await tx.update(products).set({ title }).where(eq(products.id, found.productId));
        }
        return found;
      });
    const kept = await changeCard(999_000, 'Renamed after the order');
    const after = await readOrderByTrackingToken(deps, shop.storeId, placed.trackingToken);
    expect(after.lines).toEqual(before.lines);
    expect(after.totals).toEqual(before.totals);
    expect(JSON.stringify(after)).not.toContain('Renamed after the order');
    await changeCard(kept.price, kept.title);
  });

  it('numbers orders in turn and makes a transfer wait for its payment', async () => {
    const first = await createOrder(
      deps,
      shop.storeId,
      await fillCart([[shop.card, 1]]),
      buildOrderInput(),
    );
    const second = await createOrder(
      deps,
      shop.storeId,
      await fillCart([[shop.card, 1]]),
      buildOrderInput({ paymentMethod: 'bank_transfer', phone: '+962 79 000 0000' }),
    );
    expect(second.number).toBe(first.number + 1);
    expect(second).toMatchObject({ status: 'awaiting_payment', confirmation: null });
    const view = await readOrderByTrackingToken(deps, shop.storeId, second.trackingToken);
    expect(view).toMatchObject({
      status: 'awaiting_payment',
      paymentMethod: 'bank_transfer',
      totals: { codFee: 0, total: 8_000 },
      bankTransfer: { bankName: 'Arab Bank', iban: IBAN },
      shippingAddress: { city: 'Amman', region: 'JO-AM', phone: '+962790000000' },
      shippingRate: { name: 'Standard' },
      lines: [{ productTitle: 'Gift card', quantity: 1, unitPrice: 5_000 }],
    });
  });

  it('confirms at once when the store does not ask for a code', async () => {
    await saveStoreCheckoutSettings(client, shop.owner, shop.storeId, { codConfirmation: false });
    try {
      const placed = await createOrder(
        deps,
        shop.storeId,
        await fillCart([[shop.card, 1]]),
        buildOrderInput(),
      );
      expect(placed).toMatchObject({ status: 'confirmed', confirmation: null });
    } finally {
      await saveStoreCheckoutSettings(client, shop.owner, shop.storeId, { codConfirmation: true });
    }
  });

  it('refuses what the store does not offer, and stock that is gone', async () => {
    const token = await fillCart([[shop.shirt, 1]]);
    expect(
      await catchOrderError(
        createOrder(deps, shop.storeId, token, buildOrderInput({ rateId: crypto.randomUUID() })),
      ),
    ).toEqual(['SHIPPING_UNAVAILABLE', 'rateId']);
    expect(
      await catchOrderError(
        createOrder(deps, shop.storeId, token, buildOrderInput({ phone: '12' })),
      ),
    ).toEqual(['VALIDATION', 'phone']);
    expect(
      await catchOrderError(
        createOrder(deps, shop.storeId, token, buildOrderInput({ idempotencyKey: 'short' })),
      ),
    ).toEqual(['VALIDATION', 'idempotencyKey']);
    expect(
      await catchOrderError(
        createOrder(deps, shop.storeId, token, buildOrderInput(), { market: 'SA' }),
      ),
    ).toEqual(['CURRENCY_UNSUPPORTED', undefined]);
    expect(await catchOrderError(createOrder(deps, shop.storeId, null, buildOrderInput()))).toEqual(
      ['EMPTY_CART', undefined],
    );
    // Someone else takes the last units after this cart was filled.
    const left = 3 - (await readShirtReserved());
    await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
      locationId: shop.warehouseId,
      variantId: shop.shirt,
      delta: -left,
      reason: 'damaged',
    });
    try {
      expect(
        await catchOrderError(createOrder(deps, shop.storeId, token, buildOrderInput())),
      ).toEqual(['OUT_OF_STOCK', shop.shirt]);
    } finally {
      await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
        locationId: shop.warehouseId,
        variantId: shop.shirt,
        delta: left,
        reason: 'received',
      });
    }
  });

  it('lets only one of two orders take the last unit', async () => {
    const left = 3 - (await readShirtReserved());
    expect(left).toBeGreaterThan(0);
    const tokens = await Promise.all(
      Array.from({ length: left + 1 }, () => fillCart([[shop.shirt, 1]])),
    );
    const outcomes = await Promise.allSettled(
      tokens.map((token) => createOrder(deps, shop.storeId, token, buildOrderInput())),
    );
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(left);
    const refused = outcomes.flatMap((outcome) =>
      outcome.status === 'rejected' ? [outcome.reason as unknown] : [],
    );
    expect(refused).toMatchObject([{ code: 'OUT_OF_STOCK' }]);
    expect(await readShirtReserved()).toBe(3);
  });
});

describe('the cash-on-delivery code', () => {
  it('confirms with the right code, after refusing a wrong one', async () => {
    const placed = await createOrder(
      deps,
      shop.storeId,
      await fillCart([[shop.card, 1]]),
      buildOrderInput(),
    );
    const code = readLastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    expect(
      await catchOrderError(confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, wrong)),
    ).toEqual(['CODE_INVALID', undefined]);
    // Arabic digits are the same code.
    const arabic = code.replace(/\d/gu, (digit) => String.fromCodePoint(0x0660 + Number(digit)));
    expect(await confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, arabic)).toBe(
      'confirmed',
    );
    expect(await confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, wrong)).toBe(
      'confirmed',
    );
    expect(
      await catchOrderError(sendOrderConfirmationCode(deps, shop.storeId, placed.trackingToken)),
    ).toEqual(['INVALID_STATE', undefined]);
    expect(
      (await readOrderByTrackingToken(deps, shop.storeId, placed.trackingToken)).confirmedAt,
    ).toEqual(expect.any(Date));
  });

  it('locks after five wrong tries, waits a minute between sends, and expires', async () => {
    const placed = await createOrder(
      deps,
      shop.storeId,
      await fillCart([[shop.card, 1]]),
      buildOrderInput(),
    );
    const code = readLastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 1; attempt < 5; attempt += 1) {
      expect(
        (
          await catchOrderError(
            confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, wrong),
          )
        )[0],
      ).toBe('CODE_INVALID');
    }
    expect(
      (
        await catchOrderError(confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, wrong))
      )[0],
    ).toBe('CODE_LOCKED');
    expect(
      (
        await catchOrderError(confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, code))
      )[0],
    ).toBe('CODE_LOCKED');
    // A new code may be sent only after a minute.
    expect(
      (
        await catchOrderError(sendOrderConfirmationCode(deps, shop.storeId, placed.trackingToken))
      )[0],
    ).toBe('TOO_SOON');
    const view = await readOrderByTrackingToken(deps, shop.storeId, placed.trackingToken);
    expect(view.confirmation?.resendAt.getTime()).toBeGreaterThan(Date.now());
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .update(orderConfirmationCodes)
        .set({ sentAt: new Date(Date.now() - 61_000) })
        .where(eq(orderConfirmationCodes.orderId, placed.orderId)),
    );
    const resent = await sendOrderConfirmationCode(deps, shop.storeId, placed.trackingToken);
    expect(resent).toMatchObject({
      channel: 'whatsapp',
      recipientMask: PHONE_MASK,
    });
    // The new code works until it expires.
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .update(orderConfirmationCodes)
        .set({ expiresAt: new Date(Date.now() - 1_000) })
        .where(eq(orderConfirmationCodes.orderId, placed.orderId)),
    );
    expect(
      (
        await catchOrderError(
          confirmOrderWithCode(deps, shop.storeId, placed.trackingToken, readLastCode()),
        )
      )[0],
    ).toBe('CODE_EXPIRED');
  });

  it('finds an order only by its token, in its own store', async () => {
    const placed = await createOrder(
      deps,
      shop.storeId,
      await fillCart([[shop.card, 1]]),
      buildOrderInput(),
    );
    const other = await createInventoryAccount();
    for (const [storeId, token] of [
      [other.storeA, placed.trackingToken],
      [shop.storeId, 'x'.repeat(43)],
      [shop.storeId, 'short'],
    ] as const) {
      expect((await catchOrderError(readOrderByTrackingToken(deps, storeId, token)))[0]).toBe(
        'NOT_FOUND',
      );
    }
  });
});
