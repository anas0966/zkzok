// The monthly order limit before verification (docs/tasks/P5-03-business-verification.md,
// P5-03a): 50 orders a month, counted under the order counter's lock; the team alerted at 40
// and 50; lifted by verification and during the 30-day grace of stores that existed before.
import { runInTenantContext } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { registerOutboxConsumer } from '../src/modules/events/index.ts';
import { createOrder, readStoreOrderUsage } from '../src/modules/orders/index.ts';
import { storeVerifications } from '../src/modules/verification/index.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  type OrderShop,
} from './order-harness.ts';
import { takeStoreDeliveries } from './message-harness.ts';
import { client } from './store-harness.ts';

beforeAll(async () => {
  await registerOutboxConsumer(client, LIMIT_CONSUMER, ['store.orderLimitNear']);
});

/**
 * Places an order of a gift card (not counted in stock) by bank transfer.
 *
 * @param shop - The shop.
 * @returns The order.
 */
async function placeCardOrder(shop: OrderShop) {
  const token = await fillShopCart(shop, [[shop.card, 1]]);
  return createOrder(
    ORDER_DEPS,
    shop.storeId,
    token,
    buildShopOrderInput(shop, { paymentMethod: 'bank_transfer' }),
  );
}

/**
 * Copies a placed order until the store has a number of orders this month: the limit is about
 * how many, not what they hold, so copies stand for the shoppers' orders.
 *
 * @param shop - The shop.
 * @param orderId - The order to copy.
 * @param copies - How many.
 * @param prefix - Keeps each batch's numbers and keys apart.
 * @returns Resolves once copied.
 */
async function copyOrder(
  shop: OrderShop,
  orderId: string,
  copies: number,
  prefix = 'copy',
): Promise<void> {
  await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
    tx.execute(sql`
      insert into orders
      select (jsonb_populate_record(o, jsonb_build_object(
        'id', uuidv7(),
        'number', ${prefix === 'copy' ? 100_000 : 200_000} + g,
        'idempotency_key', ${prefix} || '-' || g,
        'tracking_token_hash', ${prefix} || '-' || gen_random_uuid()
      ))).*
      from orders o, generate_series(1, ${copies}) g
      where o.id = ${orderId}`),
  );
}

/** The test's consumer of the limit alerts. */
const LIMIT_CONSUMER = 'order-limit-test';

/** The alerts taken so far, by store. */
const alerts = new Map<string, unknown[]>();

/**
 * Reads the limit alerts the store's orders raised so far.
 *
 * @param shop - The shop.
 * @returns Each alert's payload.
 */
async function readLimitAlerts(shop: OrderShop): Promise<unknown[]> {
  const taken = alerts.get(shop.storeId) ?? [];
  for (const delivery of await takeStoreDeliveries(LIMIT_CONSUMER, shop.storeId)) {
    taken.push(delivery.payload);
  }
  alerts.set(shop.storeId, taken);
  return taken;
}

/**
 * Sets the store's verification row.
 *
 * @param shop - The shop.
 * @param values - Its state.
 * @returns Resolves once saved.
 */
async function setVerification(
  shop: OrderShop,
  values: Partial<typeof storeVerifications.$inferInsert>,
): Promise<void> {
  await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
    tx
      .insert(storeVerifications)
      .values({ storeId: shop.storeId, ...values })
      .onConflictDoUpdate({ target: storeVerifications.storeId, set: values }),
  );
}

describe('the monthly order limit before verification', () => {
  it('alerts at 40 and 50, then pauses the checkout at 50', async () => {
    const shop = await createOrderShop();
    const first = await placeCardOrder(shop);
    await copyOrder(shop, first.orderId, 38);
    await placeCardOrder(shop);
    expect(await readLimitAlerts(shop)).toEqual([{ count: 40, limit: 50 }]);
    // What screen 150 shows.
    expect(await readStoreOrderUsage(client, shop.owner, shop.storeId)).toEqual({
      ordersThisMonth: 40,
      limit: 50,
    });
    await copyOrder(shop, first.orderId, 9, 'more');
    await placeCardOrder(shop);
    expect(await readLimitAlerts(shop)).toEqual([
      { count: 40, limit: 50 },
      { count: 50, limit: 50 },
    ]);
    expect(await catchOrderError(placeCardOrder(shop))).toEqual(['ORDER_LIMIT_REACHED', undefined]);

    // Verified: no limit.
    await setVerification(shop, { status: 'verified', verifiedAt: new Date() });
    expect((await placeCardOrder(shop)).orderId).toBeTruthy();
    expect(await readStoreOrderUsage(client, shop.owner, shop.storeId)).toEqual({
      ordersThisMonth: 51,
      limit: null,
    });
  });

  it('lets only one of two orders at once take the last place', async () => {
    const shop = await createOrderShop();
    const first = await placeCardOrder(shop);
    await copyOrder(shop, first.orderId, 48);
    const results = await Promise.allSettled([placeCardOrder(shop), placeCardOrder(shop)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((result) => result.status === 'rejected');
    expect(refused?.reason).toMatchObject({ code: 'ORDER_LIMIT_REACHED' });
  });

  it('does not count last month’s orders, and lets a store in its grace sell on', async () => {
    const shop = await createOrderShop();
    const first = await placeCardOrder(shop);
    await copyOrder(shop, first.orderId, 49);
    expect(await catchOrderError(placeCardOrder(shop))).toEqual(['ORDER_LIMIT_REACHED', undefined]);
    // Within the 30 days of grace the limit has not started.
    const inGrace = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    await setVerification(shop, { orderLimitStartsAt: inGrace });
    expect((await placeCardOrder(shop)).orderId).toBeTruthy();
    // Grace over; the month's orders moved to last month: the store sells again.
    await setVerification(shop, { orderLimitStartsAt: new Date(0) });
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.execute(sql`update orders set created_at = date_trunc('month', now()) - interval '1 day'`),
    );
    expect((await placeCardOrder(shop)).orderId).toBeTruthy();
  });
});
