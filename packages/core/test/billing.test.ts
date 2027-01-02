// Billing against the database (docs/tasks/P5-12-billing.md, ADR-0035), on the simulated
// gateway: a store's subscription starts in trial; a trial that ends without a card closes the
// store, and a saved card pays and opens it; a period's renewal that the bank refuses follows
// the dunning schedule (retries on days 3 and 7, closed on day 10) until a new card pays; a step
// taken twice at once charges once; and only people with the store's settings may see or pay.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  runSubscriptionStep,
  billingCharges,
  billingInvoices,
  createSimulatedBillingGateway,
  retryStorePayment,
  readStoreBilling,
  saveCardFromSetup,
  startCardSetup,
  storeSubscriptions,
  recordBillingNotice,
  type BillingNotice,
  type BillingNotifier,
  type SimulatedCardDigits,
} from '../src/modules/billing/index.ts';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import { stores } from '../src/modules/stores/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const gateway = createSimulatedBillingGateway({
  secret: 'billing-test-secret',
  pageUrl: 'http://127.0.0.1:3000/billing-simulator',
});

/** A day in milliseconds. */
const DAY = 24 * 60 * 60 * 1000;

/**
 * Creates a store whose subscription has started, and a list of what its owner was told.
 *
 * @returns The store, its billing and its notices.
 */
async function createBilledStore() {
  const store = await createCatalogStore();
  const billing = await readStoreBilling(client, store.owner, store.storeId);
  const notices: BillingNotice[] = [];
  // Through the real notifier, so the store's activity log gets its lines (P5-14).
  const notify: BillingNotifier = (notice, tx) => {
    notices.push(notice);
    return recordBillingNotice(notice, tx);
  };
  return { ...store, billing, notices, notify };
}

/**
 * Saves a test card for a store's account, as the simulator's page and the admin's return do.
 *
 * @param store - The store.
 * @param store.owner - Its owner.
 * @param store.storeId - The store.
 * @param store.accountId - Its account.
 * @param digits - The test card.
 * @param notify - Where the owner is told.
 * @param now - The current time.
 * @returns What saving did.
 */
function saveTestCard(
  store: { owner: string; storeId: string; accountId: string },
  digits: SimulatedCardDigits,
  notify: BillingNotifier,
  now: Date,
) {
  return saveCardFromSetup(
    client,
    gateway,
    store.owner,
    store.storeId,
    gateway.signCardSetup(store.accountId, digits),
    notify,
    now,
  );
}

/**
 * Moves a store's subscription on at a time.
 *
 * @param store - The store and its account.
 * @param store.storeId - The store.
 * @param store.accountId - Its account.
 * @param notify - Where the owner is told.
 * @param now - The time.
 * @returns What happened.
 */
function runStepAt(
  store: { storeId: string; accountId: string },
  notify: BillingNotifier,
  now: Date,
): Promise<string> {
  return runInTenantContext(client, { accountId: store.accountId }, (tx) =>
    runSubscriptionStep(tx, gateway, store.storeId, now, notify),
  );
}

/**
 * Reads what billing wrote for a store: its subscription, its store's lock, and its invoices.
 *
 * @param store - The store and its account.
 * @param store.storeId - The store.
 * @param store.accountId - Its account.
 * @returns The rows.
 */
function readBillingRows(store: { storeId: string; accountId: string }) {
  return runInTenantContext(client, { accountId: store.accountId }, async (tx) => {
    const [subscription] = await tx
      .select()
      .from(storeSubscriptions)
      .where(eq(storeSubscriptions.storeId, store.storeId));
    const [lock] = await tx
      .select({ lockReason: stores.lockReason, lockedAt: stores.lockedAt })
      .from(stores)
      .where(eq(stores.id, store.storeId));
    const invoices = await tx
      .select()
      .from(billingInvoices)
      .where(eq(billingInvoices.storeId, store.storeId))
      .orderBy(billingInvoices.createdAt);
    const charges = await tx
      .select()
      .from(billingCharges)
      .where(eq(billingCharges.accountId, store.accountId));
    return { subscription, lock, invoices, charges };
  });
}

describe('a store’s subscription', () => {
  it('starts in trial on the plan chosen in setup (Pro here), at its price', async () => {
    const store = await createBilledStore();
    expect(store.billing.subscription).toMatchObject({
      status: 'trial',
      planId: 'pro',
      period: 'monthly',
      priceCents: 7900,
    });
    expect(store.billing.plan).toMatchObject({ id: 'pro', staffSeats: 15, locations: 5 });
    expect(store.billing.card).toBeNull();
    expect(store.billing.invoices).toEqual([]);
  });

  it('closes the store when the trial ends without a card, and a saved card pays and opens it', async () => {
    const store = await createBilledStore();
    const trialEnd = store.billing.subscription.trialEndsAt ?? new Date();
    const after = new Date(trialEnd.getTime() + DAY);
    expect(await runStepAt(store, store.notify, new Date(trialEnd.getTime() - DAY))).toBe('none');
    expect(await runStepAt(store, store.notify, after)).toBe('trialEnded');
    let rows = await readBillingRows(store);
    expect(rows.subscription?.status).toBe('locked');
    expect(rows.lock?.lockReason).toBe('trialEnded');
    expect(store.notices.map((notice) => notice.kind)).toEqual(['trialEnded']);

    const saved = await saveTestCard(store, '4242', store.notify, after);
    expect(saved.card).toMatchObject({ brand: 'visa', last4: '4242', isDefault: true });
    expect(saved.charge?.status).toBe('succeeded');
    rows = await readBillingRows(store);
    expect(rows.subscription).toMatchObject({ status: 'active', periodStart: after });
    expect(rows.lock).toEqual({ lockReason: null, lockedAt: null });
    expect(rows.invoices).toEqual([
      expect.objectContaining({
        status: 'paid',
        totalCents: 7900,
      }),
    ]);
    expect(rows.invoices[0]?.number).toMatch(/^INV-\d{4}-\d{3,}$/u);
    expect(rows.charges).toEqual([
      expect.objectContaining({
        attempt: 1,
        status: 'succeeded',
        idempotencyKey: `invoice:${rows.invoices[0]?.id ?? ''}:1`,
      }),
    ]);
  });

  it('follows the dunning schedule when the bank refuses, until a new card pays', async () => {
    const store = await createBilledStore();
    const trialEnd = store.billing.subscription.trialEndsAt ?? new Date();
    // A card that pays the first period.
    await saveTestCard(store, '4242', store.notify, new Date(trialEnd.getTime() - DAY));
    expect(await runStepAt(store, store.notify, trialEnd)).toBe('trial');
    let rows = await readBillingRows(store);
    const periodEnd = rows.subscription?.periodEnd ?? new Date();
    expect(rows.subscription?.status).toBe('active');

    // Then one the bank refuses: the renewal fails and the schedule starts.
    await saveTestCard(store, '9995', store.notify, periodEnd);
    expect(await runStepAt(store, store.notify, periodEnd)).toBe('renewed');
    rows = await readBillingRows(store);
    expect(rows.subscription?.status).toBe('pastDue');
    expect(rows.invoices.at(-1)).toMatchObject({ status: 'open', dunningSteps: 1 });
    expect(rows.charges.at(-1)).toMatchObject({
      status: 'failed',
      declineCode: 'insufficient_funds',
    });

    const day = (days: number) => new Date(periodEnd.getTime() + days * DAY + 60_000);
    expect(await runStepAt(store, store.notify, day(1))).toBe('none');
    expect(await runStepAt(store, store.notify, day(3))).toBe('retry');
    expect(await runStepAt(store, store.notify, day(7))).toBe('retry');
    expect((await readBillingRows(store)).lock?.lockReason).toBeNull();
    expect(await runStepAt(store, store.notify, day(10))).toBe('lock');
    rows = await readBillingRows(store);
    expect(rows.subscription?.status).toBe('locked');
    expect(rows.lock?.lockReason).toBe('unpaid');
    expect(rows.charges.filter((charge) => charge.status === 'failed')).toHaveLength(3);
    expect(store.notices.map((notice) => notice.kind)).toEqual([
      'paid',
      'failed',
      'retryFailed',
      'retryFailed',
      'locked',
    ]);

    // A new card pays the open invoice and opens the store; the same invoice, a 4th attempt.
    const saved = await saveTestCard(store, '4242', store.notify, day(12));
    expect(saved.charge?.status).toBe('succeeded');
    rows = await readBillingRows(store);
    expect(rows.subscription?.status).toBe('active');
    expect(rows.lock?.lockReason).toBeNull();
    expect(rows.invoices.at(-1)).toMatchObject({ status: 'paid' });
    expect(rows.charges.at(-1)).toMatchObject({ attempt: 4, status: 'succeeded' });

    // Each step is in the store's activity log by "System", under "Billing" (P5-14).
    const log = await listAuditEvents(client, store.owner, store.accountId, {
      visibleStoreIds: null,
      category: 'billing',
      limit: 20,
    });
    expect(log.events.map((event) => event.action).reverse()).toEqual([
      'billing.invoicePaid',
      'billing.paymentFailed',
      'billing.paymentFailed',
      'billing.paymentFailed',
      'billing.storeLocked',
      'billing.storeUnlocked',
      'billing.invoicePaid',
    ]);
    const invoice = rows.invoices.at(-1);
    expect(log.events[0]).toMatchObject({
      actorType: 'system',
      storeIds: [store.storeId],
      details: { invoice: invoice?.number, amountCents: invoice?.totalCents, currency: 'USD' },
    });
    expect(log.events[1]?.details).toEqual({ invoice: invoice?.number });
  });

  it('charges once when the same step runs twice at once', async () => {
    const store = await createBilledStore();
    const trialEnd = store.billing.subscription.trialEndsAt ?? new Date();
    await saveTestCard(store, '4242', store.notify, new Date(trialEnd.getTime() - DAY));
    const results = await Promise.all([
      runStepAt(store, store.notify, trialEnd),
      runStepAt(store, store.notify, trialEnd),
    ]);
    expect(results.sort()).toEqual(['none', 'trial']);
    const rows = await readBillingRows(store);
    expect(rows.invoices).toHaveLength(1);
    expect(rows.charges).toHaveLength(1);
  });

  it('lets only people with the store’s settings see it, and takes only the account’s own card', async () => {
    const store = await createBilledStore();
    const other = await createBilledStore();
    const staff = await addMemberWithRole(store.owner, store.accountId, store.storeId, 'support');
    await expect(readStoreBilling(client, staff, store.storeId)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    // The accountant sees payouts, so billing too ("Payouts & billing", P5-14), and changes
    // nothing of it.
    const accountant = await addMemberWithRole(
      store.owner,
      store.accountId,
      store.storeId,
      'accountant',
    );
    expect((await readStoreBilling(client, accountant, store.storeId)).plan.id).toBe('pro');
    await expect(
      retryStorePayment(client, gateway, accountant, store.storeId, store.notify),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(readStoreBilling(client, randomUUID(), store.storeId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    // A card saved for another account, or a reference not signed by the gateway, is refused.
    await expect(
      saveCardFromSetup(
        client,
        gateway,
        store.owner,
        store.storeId,
        gateway.signCardSetup(other.accountId, '4242'),
        store.notify,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'setupRef' });
    await expect(
      saveCardFromSetup(client, gateway, store.owner, store.storeId, 'forged.ref', store.notify),
    ).rejects.toMatchObject({ code: 'VALIDATION' });
    // Nothing owed: "Retry" has nothing to pay, and without a card it says so.
    await expect(
      retryStorePayment(client, gateway, store.owner, store.storeId, store.notify),
    ).rejects.toMatchObject({ code: 'NO_PAYMENT_METHOD' });
    const setup = await startCardSetup(client, gateway, store.owner, store.storeId, {
      email: 'owner@example.com',
      name: 'Owner',
      returnUrl: 'http://127.0.0.1:5173/billing',
    });
    expect(setup.url).toContain('/billing-simulator?account=');
    // The other account sees none of this one's invoices.
    const theirs = await runInTenantContext(client, { accountId: other.accountId }, (tx) =>
      tx
        .select()
        .from(billingInvoices)
        .where(and(eq(billingInvoices.storeId, store.storeId))),
    );
    expect(theirs).toEqual([]);
  });
});
