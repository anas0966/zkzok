// The payouts page (P5-07, screen 70): each connected app's balance, payouts and disputes
// read live from its provider (a read it lacks answers null, a failing one marks it
// unavailable and is asked again), kept a minute per store and app; payouts: view only;
// a dispute event alerts the store once; and the bank transfers waiting, per currency.
import type { PaymentProvider } from '@zkzok/app-sdk/payments';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import { registerOutboxConsumer } from '../src/modules/events/index.ts';
import { createOrder, sumUnpaidStoreOrders } from '../src/modules/orders/index.ts';
import {
  PAYOUTS_CACHE_MS,
  PaymentError,
  handlePaymentWebhook,
  readStorePayoutsOverview,
} from '../src/modules/payments/index.ts';
import { takeStoreDeliveries } from './message-harness.ts';
import { ORDER_DEPS, buildShopOrderInput, createOrderShop, fillShopCart } from './order-harness.ts';
import { createCardShop, createFakePaymentProvider, createPaymentDeps } from './payment-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

/** The consumer these tests read the dispute events with. */
const CONSUMER = 'payouts-test';

beforeAll(async () => {
  await registerOutboxConsumer(client, CONSUMER, ['payment.disputeOpened']);
});

/**
 * A fake provider that also reads its balance, payouts and disputes, each call counted.
 *
 * @param failPayouts - Whether the payouts read fails.
 * @returns The provider and its reads.
 */
function createReadingProvider(failPayouts = false) {
  const reads = {
    retrieveBalance: vi.fn(() =>
      Promise.resolve({
        available: [{ amount: 321_040, currency: 'JOD' }],
        pending: [],
      }),
    ),
    listPayouts: vi.fn(() =>
      failPayouts
        ? Promise.reject(new Error('provider down'))
        : Promise.resolve([
            {
              id: 'po_1',
              amount: 214_000,
              currency: 'JOD',
              status: 'inTransit' as const,
              arrivalDate: new Date('2026-12-04T00:00:00Z'),
              destination: 'Arab Bank •••• 4410',
              failureCode: null,
            },
          ]),
    ),
    listDisputes: vi.fn(() =>
      Promise.resolve([
        {
          id: 'dp_1',
          amount: 8900,
          currency: 'JOD',
          reason: 'product_not_received',
          status: 'needsResponse' as const,
          respondBy: new Date('2026-12-09T00:00:00Z'),
          openedAt: new Date('2026-11-29T00:00:00Z'),
          orderId: null,
          dashboardUrl: 'https://dashboard.fake.test/test/disputes/dp_1',
        },
      ]),
    ),
  };
  const provider: PaymentProvider = { ...createFakePaymentProvider(), ...reads };
  return { provider, reads };
}

describe('the payouts page', () => {
  it('reads each connected app live, then reuses it for a minute', async () => {
    const { provider, reads } = createReadingProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(deps);
    const now = new Date();
    const [stripe] = await readStorePayoutsOverview(deps, shop.owner, shop.storeId, now);
    expect(stripe).toMatchObject({
      appId: 'stripe',
      mode: 'test',
      dashboardUrl: 'https://dashboard.fake.test/test',
      balance: { available: [{ amount: 321_040, currency: 'JOD' }] },
      payouts: [{ id: 'po_1', status: 'inTransit' }],
      disputes: [{ id: 'dp_1', status: 'needsResponse' }],
      unavailable: false,
    });
    await readStorePayoutsOverview(deps, shop.owner, shop.storeId, new Date(now.getTime() + 1000));
    expect(reads.retrieveBalance).toHaveBeenCalledTimes(1);
    const later = new Date(now.getTime() + PAYOUTS_CACHE_MS + 1);
    await readStorePayoutsOverview(deps, shop.owner, shop.storeId, later);
    expect(reads.retrieveBalance).toHaveBeenCalledTimes(2);
  });

  it('answers null for the reads a provider lacks, and keeps the others when one fails', async () => {
    const plain = createPaymentDeps(createFakePaymentProvider());
    const shop = await createCardShop(plain);
    expect(await readStorePayoutsOverview(plain, shop.owner, shop.storeId)).toEqual([
      expect.objectContaining({ balance: null, payouts: null, disputes: null, unavailable: false }),
    ]);
    const { provider, reads } = createReadingProvider(true);
    const failing = createPaymentDeps(provider);
    const other = await createCardShop(failing);
    const [app] = await readStorePayoutsOverview(failing, other.owner, other.storeId);
    expect(app).toMatchObject({ payouts: null, unavailable: true });
    expect(app?.balance).not.toBeNull();
    // A failed read is not kept: the next visit asks again.
    await readStorePayoutsOverview(failing, other.owner, other.storeId);
    expect(reads.listPayouts).toHaveBeenCalledTimes(2);
  });

  it('is read with payouts: view in the member’s own store only', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createCardShop(deps);
    const other = await createOrderShop();
    const support = await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'support');
    await expect(readStorePayoutsOverview(deps, support, shop.storeId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(readStorePayoutsOverview(deps, other.owner, shop.storeId)).rejects.toBeInstanceOf(
      PaymentError,
    );
    // A store with no app connected has nothing to read.
    expect(await readStorePayoutsOverview(deps, other.owner, other.storeId)).toEqual([]);
  });
});

describe('a dispute at the provider', () => {
  it('alerts the store once, keeping nothing of it', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(deps);
    const dispute = { id: 'dp_9', amount: 8900, currency: 'JOD', reason: 'fraudulent' };
    const webhook = provider.signDispute(`evt_${shop.storeId}`, dispute);
    expect(
      await handlePaymentWebhook(deps, 'stripe', shop.storeId, webhook.headers, webhook.body),
    ).toBe('handled');
    expect(
      await handlePaymentWebhook(deps, 'stripe', shop.storeId, webhook.headers, webhook.body),
    ).toBe('duplicate');
    const deliveries = await takeStoreDeliveries(CONSUMER, shop.storeId);
    expect(deliveries.map((delivery) => [delivery.kind, delivery.payload])).toEqual([
      ['payment.disputeOpened', { appId: 'stripe', ...dispute }],
    ]);
    // Once in the store's activity log too, by "System", under "Payments" (P5-14).
    const log = await listAuditEvents(client, shop.owner, shop.accountId, {
      visibleStoreIds: null,
      category: 'payments',
      limit: 10,
    });
    expect(log.events.filter((event) => event.action === 'payments.disputeOpened')).toEqual([
      expect.objectContaining({
        actorType: 'system',
        storeIds: [shop.storeId],
        details: { app: 'stripe', amount: 8900, currency: 'JOD', reason: 'fraudulent' },
      }),
    ]);
  });
});

describe('bank transfers to confirm', () => {
  it('sums the unpaid ones per currency, for a member who sees orders', async () => {
    const shop = await createOrderShop();
    for (const quantity of [1, 2]) {
      const token = await fillShopCart(shop, [[shop.card, quantity]]);
      await createOrder(
        ORDER_DEPS,
        shop.storeId,
        token,
        buildShopOrderInput(shop, { paymentMethod: 'bank_transfer' }),
      );
    }
    const token = await fillShopCart(shop, [[shop.card, 1]]);
    await createOrder(ORDER_DEPS, shop.storeId, token, buildShopOrderInput(shop));
    const [jod] = await sumUnpaidStoreOrders(client, shop.owner, shop.storeId, 'bank_transfer');
    expect(jod).toMatchObject({ currency: 'JOD', count: 2 });
    expect(jod?.amount).toBeGreaterThan(0);
    expect(await sumUnpaidStoreOrders(client, shop.owner, shop.storeId, 'card')).toEqual([]);
  });
});
