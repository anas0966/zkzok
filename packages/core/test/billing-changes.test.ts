// Changing a store's subscription (docs/tasks/P5-12-billing.md, screen 92), against the
// database on the simulated gateway: a plan changed in trial costs nothing today; in a paid
// period an upgrade charges the rest of the period and a downgrade keeps the difference as
// credit for the next invoice; a smaller plan is refused while the store passes its limits;
// staff seats and locations are refused past the plan's limits; cancelling and pausing take
// effect at the period's end; and a closed store's checkout takes no order.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import {
  billingInvoiceLines,
  updateStorePlan,
  createSimulatedBillingGateway,
  readPlanChangePreview,
  readStoreBilling,
  runSubscriptionStep,
  saveCardFromSetup,
  scheduleSubscriptionEnd,
} from '../src/modules/billing/index.ts';
import { createStoreLocation } from '../src/modules/inventory/index.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import { readStoreBillingFacts, recordStoreLock } from '../src/modules/stores/index.ts';
import {
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  ORDER_DEPS,
} from './order-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const gateway = createSimulatedBillingGateway({
  secret: 'billing-changes-secret',
  pageUrl: 'http://127.0.0.1:3000/billing-simulator',
});
const DAY = 24 * 60 * 60 * 1000;
const notify = (): Promise<void> => Promise.resolve();

/**
 * Creates a store on Pro whose first month is paid with a test card.
 *
 * @returns The store, and its paid period's start and end.
 */
async function createPaidStore() {
  const store = await createCatalogStore();
  const billing = await readStoreBilling(client, store.owner, store.storeId);
  const start = billing.subscription.trialEndsAt ?? new Date();
  await saveCardFromSetup(
    client,
    gateway,
    store.owner,
    store.storeId,
    gateway.signCardSetup(store.accountId, '4242'),
    notify,
    new Date(start.getTime() - DAY),
  );
  await runStep(store, start);
  const paid = await readStoreBilling(client, store.owner, store.storeId, start);
  return { ...store, start, end: paid.subscription.periodEnd ?? start };
}

/**
 * Moves a store's subscription on at a time.
 *
 * @param store - The store and its account.
 * @param store.storeId - The store.
 * @param store.accountId - Its account.
 * @param now - The time.
 * @returns What happened.
 */
function runStep(store: { storeId: string; accountId: string }, now: Date): Promise<string> {
  return runInTenantContext(client, { accountId: store.accountId }, (tx) =>
    runSubscriptionStep(tx, gateway, store.storeId, now, notify),
  );
}

describe('changing plan', () => {
  it('changes a trial’s plan at no cost today, and the store’s plan follows', async () => {
    const store = await createCatalogStore();
    const preview = await readPlanChangePreview(client, store.owner, store.storeId, {
      planId: 'basic',
      period: 'yearly',
    });
    expect(preview).toMatchObject({ dueTodayCents: 0, thenCents: 27_840, excess: [] });
    const changed = await updateStorePlan(
      client,
      gateway,
      store.owner,
      store.storeId,
      {
        planId: 'basic',
        period: 'yearly',
      },
      notify,
    );
    expect(changed).toMatchObject({
      planId: 'basic',
      period: 'yearly',
      priceCents: 27_840,
      status: 'trial',
    });
    const facts = await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      readStoreBillingFacts(tx, store.storeId),
    );
    expect(facts).toMatchObject({ plan: 'basic', billingInterval: 'yearly' });
    await expect(
      updateStorePlan(
        client,
        gateway,
        store.owner,
        store.storeId,
        { planId: 'pause', period: 'monthly' },
        notify,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'planId' });
  });

  it('charges an upgrade for the rest of the period, and keeps a downgrade’s difference as credit', async () => {
    const store = await createPaidStore();
    const middle = new Date(
      store.start.getTime() + (store.end.getTime() - store.start.getTime()) / 2,
    );
    const up = await readPlanChangePreview(
      client,
      store.owner,
      store.storeId,
      { planId: 'advanced', period: 'monthly' },
      middle,
    );
    // Half of Pro back (39.50), half of Advanced (149.50) charged: 110.00 today.
    expect(up.creditCents + up.chargeCents).toBeGreaterThan(0);
    expect(up.dueTodayCents).toBe(up.chargeCents - up.creditCents);
    expect(Math.abs(up.dueTodayCents - 11_000)).toBeLessThanOrEqual(2);
    await updateStorePlan(
      client,
      gateway,
      store.owner,
      store.storeId,
      { planId: 'advanced', period: 'monthly' },
      notify,
      middle,
    );

    const later = new Date(middle.getTime() + DAY);
    const down = await readPlanChangePreview(
      client,
      store.owner,
      store.storeId,
      { planId: 'basic', period: 'monthly' },
      later,
    );
    expect(down.dueTodayCents).toBe(0);
    const changed = await updateStorePlan(
      client,
      gateway,
      store.owner,
      store.storeId,
      { planId: 'basic', period: 'monthly' },
      notify,
      later,
    );
    expect(changed.creditCents).toBe(down.creditCents - down.chargeCents);
    expect(changed).toMatchObject({ planId: 'basic', priceCents: 2900, status: 'active' });

    // The renewal takes the credit off Basic's price.
    expect(await runStep(store, store.end)).toBe('renewed');
    const billing = await readStoreBilling(client, store.owner, store.storeId, store.end);
    const renewal = billing.invoices[0];
    const lines = await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      tx
        .select()
        .from(billingInvoiceLines)
        .where(eq(billingInvoiceLines.invoiceId, renewal?.id ?? '')),
    );
    const credit = Math.min(changed.creditCents, 2900);
    expect(lines.map((line) => [line.kind, line.amountCents]).sort()).toEqual(
      [
        ['credit', -credit],
        ['plan', 2900],
      ].sort(),
    );
    expect(renewal?.totalCents).toBe(2900 - credit);
  });

  it('refuses a smaller plan, a staff seat or a location past the plan’s limits', async () => {
    const store = await createCatalogStore();
    await readStoreBilling(client, store.owner, store.storeId);
    await addMemberWithRole(store.owner, store.accountId, store.storeId, 'support');
    await addMemberWithRole(store.owner, store.accountId, store.storeId, 'support');
    // Basic has one staff seat: two people with a role must go first.
    const preview = await readPlanChangePreview(client, store.owner, store.storeId, {
      planId: 'basic',
      period: 'monthly',
    });
    expect(preview.excess).toEqual([{ limit: 'staffSeats', excess: 1 }]);
    await expect(
      updateStorePlan(
        client,
        gateway,
        store.owner,
        store.storeId,
        { planId: 'basic', period: 'monthly' },
        notify,
      ),
    ).rejects.toMatchObject({ code: 'PLAN_LIMIT', field: 'staffSeats' });

    // A store on Basic takes one person, and two locations.
    const small = await createCatalogStore();
    await readStoreBilling(client, small.owner, small.storeId);
    await updateStorePlan(
      client,
      gateway,
      small.owner,
      small.storeId,
      { planId: 'basic', period: 'monthly' },
      notify,
    );
    await addMemberWithRole(small.owner, small.accountId, small.storeId, 'support');
    await expect(
      addMemberWithRole(small.owner, small.accountId, small.storeId, 'support'),
    ).rejects.toMatchObject({ code: 'PLAN_LIMIT', field: 'storeId' });
    const location = { name: 'Shop', kind: 'retail', country: 'JO' } as const;
    const used = (await createStoreLocation(client, small.owner, small.storeId, location)).length;
    for (let added = used; added < 2; added += 1) {
      await createStoreLocation(client, small.owner, small.storeId, {
        ...location,
        name: `Shop ${String(added)}`,
      });
    }
    await expect(
      createStoreLocation(client, small.owner, small.storeId, {
        ...location,
        name: 'One too many',
      }),
    ).rejects.toMatchObject({ code: 'PLAN_LIMIT', field: 'locationId' });
  });
});

describe('the period’s end', () => {
  it('closes a cancelled store at its period’s end, unless the owner resumes first', async () => {
    const store = await createPaidStore();
    const cancelled = await scheduleSubscriptionEnd(
      client,
      store.owner,
      store.storeId,
      'cancel',
      store.start,
    );
    expect(cancelled.cancelAtPeriodEnd).toBe(true);
    const resumed = await scheduleSubscriptionEnd(
      client,
      store.owner,
      store.storeId,
      'resume',
      store.start,
    );
    expect(resumed.cancelAtPeriodEnd).toBe(false);
    await scheduleSubscriptionEnd(client, store.owner, store.storeId, 'cancel', store.start);
    expect(await runStep(store, store.end)).toBe('cancelled');
    const billing = await readStoreBilling(client, store.owner, store.storeId, store.end);
    expect(billing.subscription.status).toBe('cancelled');
    const log = await listAuditEvents(client, store.owner, store.accountId, {
      visibleStoreIds: null,
      category: 'billing',
      limit: 5,
    });
    expect(log.events[0]).toMatchObject({
      action: 'billing.subscriptionEnded',
      actorType: 'system',
      storeIds: [store.storeId],
    });
    await expect(
      scheduleSubscriptionEnd(client, store.owner, store.storeId, 'resume', store.end),
    ).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
  });

  it('pauses a store for $9 at its period’s end, and a new plan opens it', async () => {
    const store = await createPaidStore();
    await scheduleSubscriptionEnd(client, store.owner, store.storeId, 'pause', store.start);
    expect(await runStep(store, store.end)).toBe('paused');
    let billing = await readStoreBilling(client, store.owner, store.storeId, store.end);
    expect(billing.subscription).toMatchObject({
      status: 'paused',
      planId: 'pause',
      priceCents: 900,
    });
    expect(billing.invoices[0]).toMatchObject({ status: 'paid', totalCents: 900 });
    let facts = await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      readStoreBillingFacts(tx, store.storeId),
    );
    expect(facts?.lockReason).toBe('paused');
    await updateStorePlan(
      client,
      gateway,
      store.owner,
      store.storeId,
      { planId: 'pro', period: 'monthly' },
      notify,
      new Date(store.end.getTime() + DAY),
    );
    billing = await readStoreBilling(client, store.owner, store.storeId);
    expect(billing.subscription).toMatchObject({ status: 'active', planId: 'pro' });
    facts = await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      readStoreBillingFacts(tx, store.storeId),
    );
    expect(facts?.lockReason).toBeNull();
  });
});

describe('a closed store', () => {
  it('takes no order at checkout', async () => {
    const shop = await createOrderShop();
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    await runInTenantContext(client, { accountId: shop.accountId }, (tx) =>
      recordStoreLock(tx, shop.storeId, 'unpaid'),
    );
    expect(
      await catchOrderError(
        createOrder(ORDER_DEPS, shop.storeId, token, buildShopOrderInput(shop)),
      ),
    ).toEqual(['STORE_CLOSED', undefined]);
    await runInTenantContext(client, { accountId: shop.accountId }, (tx) =>
      recordStoreLock(tx, shop.storeId, null),
    );
    await expect(
      createOrder(ORDER_DEPS, shop.storeId, token, buildShopOrderInput(shop)),
    ).resolves.toMatchObject({ orderId: expect.any(String) as unknown });
  });
});
