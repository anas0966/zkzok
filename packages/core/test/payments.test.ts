// Card payments through a payment app (docs/tasks/P5-05-checkout-payments.md): the card
// option only for a verified store with an app; the order paid only by the provider's signed
// webhook; a declined card retried on the same attempt; one charge per key; payments after the
// order ended refunded; refunds sent to the app and settled by its answer; each store its own.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { readAppConnection } from '../src/modules/apps/index.ts';
import { registerOutboxConsumer } from '../src/modules/events/index.ts';
import {
  calculateCheckoutQuote,
  cancelExpiredOrders,
  createOrder,
  createOrderRefund,
  findStoreOrder,
  markOrderPaid,
  moveOrderToCashOnDelivery,
} from '../src/modules/orders/index.ts';
import { orderEvents, orders } from '../src/modules/orders/schema.ts';
import {
  PAYMENT_CONSUMER_KINDS,
  PaymentError,
  createPaymentConsumers,
  handlePaymentWebhook,
  isStoreTakingCards,
  listOrderPaymentAttempts,
  readOrderPaymentState,
  startOrderPayment,
} from '../src/modules/payments/index.ts';
import { takeStoreDeliveries } from './message-harness.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  readShopOwner,
  readShopShirtReserved,
  type OrderShop,
} from './order-harness.ts';
import {
  createCardShop,
  createFakeConnector,
  createFakePaymentProvider,
  createPaymentDeps,
  type FakePaymentProvider,
} from './payment-harness.ts';
import { storeVerifications } from '../src/modules/verification/index.ts';
import { TEST_PAYMENT_KEYS, markTestStoreVerified } from '../src/testing/verification.ts';
import { client } from './store-harness.ts';

const CONSUMER = 'payment-refunds';
const RETURN_URL = 'http://shop.localhost:4330/checkout/return';

beforeAll(async () => {
  await registerOutboxConsumer(client, CONSUMER, PAYMENT_CONSUMER_KINDS);
});

/**
 * Places a card order in a shop that takes cards.
 *
 * @param shop - The shop.
 * @param provider - The provider.
 * @returns The order's id and tracking token.
 */
async function placeCardOrder(shop: OrderShop, provider: FakePaymentProvider) {
  const deps = {
    ...ORDER_DEPS,
    isCardPaymentReady: (storeId: string) =>
      isStoreTakingCards(createPaymentDeps(provider), storeId),
  };
  const token = await fillShopCart(shop, [[shop.shirt, 2]]);
  return createOrder(
    deps,
    shop.storeId,
    token,
    buildShopOrderInput(shop, { paymentMethod: 'card' }),
  );
}

/**
 * Places a card order whose first card was declined (146): it still waits for its payment.
 *
 * @param shop - The shop.
 * @param provider - The provider.
 * @returns The order's id and tracking token.
 */
async function placeDeclinedCardOrder(shop: OrderShop, provider: FakePaymentProvider) {
  const deps = createPaymentDeps(provider);
  const placed = await placeCardOrder(shop, provider);
  await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
  const declined = provider.settle(provider.lastPaymentRef(), {
    status: 'requiresPaymentMethod',
    failureCode: 'card_declined',
  });
  await handlePaymentWebhook(deps, 'stripe', shop.storeId, declined.headers, declined.body);
  return placed;
}

/**
 * Runs the payments' consumer on a store's deliveries.
 *
 * @param provider - The provider.
 * @param storeId - The store.
 * @returns How many it handled.
 */
async function runPaymentConsumer(provider: FakePaymentProvider, storeId: string): Promise<number> {
  const [consumer] = createPaymentConsumers(createPaymentDeps(provider));
  const deliveries = await takeStoreDeliveries(CONSUMER, storeId);
  for (const delivery of deliveries) await consumer?.handle(delivery);
  return deliveries.length;
}

/**
 * Reads an order's timeline kinds.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The kinds, oldest first.
 */
async function readOrderEventKinds(storeId: string, orderId: string): Promise<string[]> {
  const rows = await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .select()
      .from(orderEvents)
      .where(eq(orderEvents.orderId, orderId))
      .orderBy(orderEvents.createdAt),
  );
  return rows.map((row) => row.kind);
}

describe('the card option', () => {
  it('shows only for a verified store with a payment app that has a provider', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createOrderShop();
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    await markTestStoreVerified(client, shop.storeId);
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    const { addStoreApp, connectApp } = await import('../src/modules/apps/index.ts');
    await addStoreApp(client, shop.owner, shop.storeId, 'paypal', 'free');
    // PayPal has no provider in these dependencies.
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    await addStoreApp(client, shop.owner, shop.storeId, 'stripe', 'free');
    // Installed, not yet connected with the merchant's keys (P5-06).
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(true);
    // A verification sent back for action (a recheck, a document) takes cards away at once,
    // the app still connected (P5-16).
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.update(storeVerifications).set({ status: 'actionNeeded' }),
    );
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    await markTestStoreVerified(client, shop.storeId);
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(true);
    // An app that does not charge in the store's currency (JOD) hides the option.
    const usdOnly = createFakeConnector(provider);
    const otherCurrency = { ...deps, apps: () => ({ ...usdOnly, currencies: ['USD'] }) };
    expect(await isStoreTakingCards(otherCurrency, shop.storeId)).toBe(false);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const quote = await calculateCheckoutQuote(
      { ...ORDER_DEPS, isCardPaymentReady: (storeId) => isStoreTakingCards(deps, storeId) },
      shop.storeId,
      token,
      { country: 'JO', region: 'JO-AM', rateId: shop.rateId, paymentMethod: null },
    );
    expect(quote.payments.map((payment) => payment.method)).toEqual([
      'card',
      'cod',
      'bank_transfer',
    ]);
    // Without the option, a card order is refused.
    expect(
      await catchOrderError(
        createOrder(
          ORDER_DEPS,
          shop.storeId,
          token,
          buildShopOrderInput(shop, { paymentMethod: 'card' }),
        ),
      ),
    ).toEqual(['PAYMENT_UNAVAILABLE', 'paymentMethod']);
  });
});

describe('paying by card', () => {
  it('waits for the provider: the webhook alone makes the order paid, once', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    expect(placed.status).toBe('awaiting_payment');
    expect(await readShopShirtReserved(shop)).toBe(2);

    const entry = await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    expect(entry).toMatchObject({ kind: 'fields', origin: 'https://fields.test' });
    // Asking again resumes the same attempt: the same key, one payment.
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, false);
    expect(provider.createKeys).toEqual([`${placed.orderId}:1`, `${placed.orderId}:1`]);
    const ref = provider.lastPaymentRef();
    expect(await readOrderPaymentState(client, shop.storeId, placed.orderId)).toMatchObject({
      status: 'pending',
      paid: false,
      awaiting: true,
    });

    // A forged or altered webhook changes nothing.
    const genuine = provider.settle(ref, { status: 'succeeded' });
    await expect(
      handlePaymentWebhook(deps, 'stripe', shop.storeId, new Headers(), genuine.body),
    ).rejects.toThrow(PaymentError);
    await expect(
      handlePaymentWebhook(deps, 'stripe', shop.storeId, genuine.headers, `${genuine.body} `),
    ).rejects.toThrow(PaymentError);
    expect((await readOrderPaymentState(client, shop.storeId, placed.orderId)).paid).toBe(false);

    expect(
      await handlePaymentWebhook(deps, 'stripe', shop.storeId, genuine.headers, genuine.body),
    ).toBe('handled');
    expect(
      await handlePaymentWebhook(deps, 'stripe', shop.storeId, genuine.headers, genuine.body),
    ).toBe('duplicate');
    // The connection's page shows the last event the app sent (ADR-0032).
    expect(
      (await readAppConnection(deps, readShopOwner(shop).userId, shop.storeId, 'stripe'))
        ?.lastEvent,
    ).toMatchObject({
      type: expect.any(String) as unknown,
      receivedAt: expect.any(Date) as unknown,
    });
    const order = await findStoreOrder(
      client,
      readShopOwner(shop).userId,
      shop.storeId,
      placed.orderId,
    );
    expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(await readOrderEventKinds(shop.storeId, placed.orderId)).toEqual([
      'placed',
      'paidByCard',
    ]);
    // Paid: no new attempt.
    await expect(
      startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('records a declined card and a failed bank check, and takes another card on the same attempt', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    const ref = provider.lastPaymentRef();
    const declined = provider.settle(ref, {
      status: 'requiresPaymentMethod',
      failureCode: 'card_declined',
    });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, declined.headers, declined.body);
    expect(await readOrderPaymentState(client, shop.storeId, placed.orderId)).toMatchObject({
      status: 'pending',
      failureCode: 'card_declined',
      paid: false,
    });
    const challenged = provider.settle(ref, { status: 'requiresAction', failureCode: null });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, challenged.headers, challenged.body);
    expect((await readOrderPaymentState(client, shop.storeId, placed.orderId)).status).toBe(
      'requiresAction',
    );
    const failedCheck = provider.settle(ref, {
      status: 'requiresPaymentMethod',
      failureCode: 'authentication_failed',
    });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, failedCheck.headers, failedCheck.body);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    expect(new Set(provider.createKeys)).toEqual(new Set([`${placed.orderId}:1`]));
    const approved = provider.settle(ref, { status: 'succeeded', failureCode: null });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, approved.headers, approved.body);
    expect(await readOrderEventKinds(shop.storeId, placed.orderId)).toEqual([
      'placed',
      'paymentFailed',
      'paymentFailed',
      'paidByCard',
    ]);
  });

  it('leaves an order unpaid when the amount differs, and refunds what was paid', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    const ref = provider.lastPaymentRef();
    const short = provider.settle(ref, { status: 'succeeded', amount: 100 });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, short.headers, short.body);
    expect((await readOrderPaymentState(client, shop.storeId, placed.orderId)).paid).toBe(false);
    expect(await runPaymentConsumer(provider, shop.storeId)).toBe(1);
    expect(provider.refundCalls).toEqual([
      { paymentRef: ref, amount: 100, key: expect.stringMatching(/^auto-refund:/u) as string },
    ]);
  });

  it('cancels a card order after 30 minutes, and refunds a payment that comes later', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .update(orders)
        .set({ createdAt: new Date(Date.now() - 31 * 60_000) })
        .where(eq(orders.id, placed.orderId)),
    );
    expect(await cancelExpiredOrders(client)).toBeGreaterThanOrEqual(1);
    expect(await readShopShirtReserved(shop)).toBe(0);
    const late = provider.settle(provider.lastPaymentRef(), { status: 'succeeded' });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, late.headers, late.body);
    const order = await findStoreOrder(
      client,
      readShopOwner(shop).userId,
      shop.storeId,
      placed.orderId,
    );
    expect(order).toMatchObject({ status: 'cancelled', paymentStatus: 'pending' });
    expect(await runPaymentConsumer(provider, shop.storeId)).toBe(1);
    expect(provider.refundCalls).toHaveLength(1);
  });
});

describe('switching to cash on delivery (screen 146)', () => {
  it('moves a waiting card order to cash on delivery with its fee, and refunds a late card payment', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeDeclinedCardOrder(shop, provider);

    expect(
      await catchOrderError(moveOrderToCashOnDelivery(ORDER_DEPS, shop.storeId, 'x'.repeat(43))),
    ).toEqual(['NOT_FOUND', undefined]);
    const before = await findStoreOrder(
      client,
      readShopOwner(shop).userId,
      shop.storeId,
      placed.orderId,
    );
    const switched = await moveOrderToCashOnDelivery(
      ORDER_DEPS,
      shop.storeId,
      placed.trackingToken,
    );
    expect(switched).toEqual({ codeSent: true });
    const order = await findStoreOrder(
      client,
      readShopOwner(shop).userId,
      shop.storeId,
      placed.orderId,
    );
    // The same order and its held stock, now paid on delivery with the zone's fee, and
    // waiting for its code.
    expect(order).toMatchObject({
      paymentMethod: 'cod',
      status: 'unconfirmed',
      totals: { codFee: 2_000, total: before.totals.total + 2_000 },
    });
    expect(await readShopShirtReserved(shop)).toBe(2);
    expect(await readOrderEventKinds(shop.storeId, placed.orderId)).toContain('switchedToCod');
    // Only once, and no more card payment for it.
    expect(
      await catchOrderError(
        moveOrderToCashOnDelivery(ORDER_DEPS, shop.storeId, placed.trackingToken),
      ),
    ).toEqual(['INVALID_STATE', undefined]);
    await expect(
      startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true),
    ).rejects.toThrow(PaymentError);

    // The card payment that still lands goes back.
    const late = provider.settle(provider.lastPaymentRef(), { status: 'succeeded' });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, late.headers, late.body);
    expect(
      await findStoreOrder(client, readShopOwner(shop).userId, shop.storeId, placed.orderId),
    ).toMatchObject({ paymentMethod: 'cod', paymentStatus: 'pending' });
    expect(await runPaymentConsumer(provider, shop.storeId)).toBe(1);
    expect(provider.refundCalls).toHaveLength(1);
  });

  it('refuses the switch where cash on delivery is not offered', async () => {
    const provider = createFakePaymentProvider();
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    await runInTenantContext(client, { storeId: shop.storeId }, async (tx) => {
      const { shippingZones } = await import('../src/modules/shipping/schema.ts');
      await tx.update(shippingZones).set({ codEnabled: false });
    });
    expect(
      await catchOrderError(
        moveOrderToCashOnDelivery(ORDER_DEPS, shop.storeId, placed.trackingToken),
      ),
    ).toEqual(['PAYMENT_UNAVAILABLE', 'paymentMethod']);
  });
});

describe('refunds through the payment app', () => {
  it('sends the refund to the app and completes it on the provider’s answer', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(createPaymentDeps(provider));
    const placed = await placeCardOrder(shop, provider);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    const ref = provider.lastPaymentRef();
    const paid = provider.settle(ref, { status: 'succeeded' });
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, paid.headers, paid.body);
    const owner = readShopOwner(shop);
    const refunded = await createOrderRefund(client, owner, shop.storeId, placed.orderId, {
      amount: 5_000,
      method: 'original_payment',
      reason: 'Damaged',
    });
    expect(refunded.refunds[0]).toMatchObject({ status: 'processing', method: 'original_payment' });
    expect(refunded.paymentStatus).toBe('paid');
    expect(await runPaymentConsumer(provider, shop.storeId)).toBe(1);
    // A retried delivery sends nothing new.
    expect(provider.refundCalls).toHaveLength(1);
    const refundRef = `re_${provider.refundCalls[0]?.key ?? ''}`;
    const settled = provider.settleRefund(refundRef, 'succeeded');
    expect(
      await handlePaymentWebhook(deps, 'stripe', shop.storeId, settled.headers, settled.body),
    ).toBe('handled');
    const order = await findStoreOrder(client, owner.userId, shop.storeId, placed.orderId);
    expect(order.refunds[0]).toMatchObject({ status: 'completed' });
    expect(order).toMatchObject({ paymentStatus: 'partially_refunded', refunded: 5_000 });

    // A failed refund frees its amount again.
    await createOrderRefund(client, owner, shop.storeId, placed.orderId, {
      amount: 1_000,
      method: 'original_payment',
      reason: 'Late',
    });
    await runPaymentConsumer(provider, shop.storeId);
    const second = provider.settleRefund(`re_${provider.refundCalls[1]?.key ?? ''}`, 'failed');
    await handlePaymentWebhook(deps, 'stripe', shop.storeId, second.headers, second.body);
    const after = await findStoreOrder(client, owner.userId, shop.storeId, placed.orderId);
    expect(after.refunds.map((refund) => refund.status).sort()).toEqual(['completed', 'failed']);
    expect(after.refunded).toBe(5_000);
  });

  it('refuses a refund to the original payment for an order not paid by card', async () => {
    const shop = await createOrderShop();
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const placed = await createOrder(
      ORDER_DEPS,
      shop.storeId,
      token,
      buildShopOrderInput(shop, { paymentMethod: 'bank_transfer' }),
    );
    const owner = readShopOwner(shop);
    await markOrderPaid(client, owner, shop.storeId, placed.orderId);
    expect(
      await catchOrderError(
        createOrderRefund(client, owner, shop.storeId, placed.orderId, {
          amount: 100,
          method: 'original_payment',
          reason: 'Damaged',
        }),
      ),
    ).toEqual(['VALIDATION', 'method']);
  });
});

describe('the admin’s order page (P5-05)', () => {
  it('lists a card order’s attempts to its store’s members only', async () => {
    const provider = createFakePaymentProvider();
    const shop = await createCardShop(createPaymentDeps(provider));
    const other = await createOrderShop();
    const placed = await placeDeclinedCardOrder(shop, provider);
    const owner = readShopOwner(shop).userId;
    expect(
      await listOrderPaymentAttempts(client, owner, shop.storeId, placed.orderId),
    ).toMatchObject([
      { attempt: 1, appId: 'stripe', status: 'pending', failureCode: 'card_declined' },
    ]);
    expect(await listOrderPaymentAttempts(client, owner, shop.storeId, 'not-an-id')).toEqual([]);
    await expect(
      listOrderPaymentAttempts(client, readShopOwner(other).userId, shop.storeId, placed.orderId),
    ).rejects.toThrow();
  });
});

describe('each store its own', () => {
  it('ignores a webhook sent to another store’s address', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(deps);
    const other = await createCardShop(deps);
    const placed = await placeCardOrder(shop, provider);
    await startOrderPayment(deps, shop.storeId, placed.orderId, RETURN_URL, true);
    const webhook = provider.settle(provider.lastPaymentRef(), { status: 'succeeded' });
    expect(
      await handlePaymentWebhook(deps, 'stripe', other.storeId, webhook.headers, webhook.body),
    ).toBe('ignored');
    expect((await readOrderPaymentState(client, shop.storeId, placed.orderId)).paid).toBe(false);
    // A store that has not connected the app has no address for it.
    const bare = await createOrderShop();
    await expect(
      handlePaymentWebhook(deps, 'stripe', bare.storeId, webhook.headers, webhook.body),
    ).rejects.toThrow(PaymentError);
  });
});
