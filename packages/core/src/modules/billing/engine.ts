/**
 * The billing engine (P5-12, ADR-0035): what happens to one store's subscription, inside its
 * account's transaction. A finished setup starts the trial; the trial's end, or a period's,
 * issues the next invoice and charges the account's card; a failed charge follows the dunning
 * schedule up to locking the store; a paid invoice opens it again. The row is locked for the
 * whole step, and every charge has its own idempotency key, so a step taken twice at once
 * charges once.
 * @module billing
 */
import type { TenantTransaction } from '@zkzok/db';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { recordSystemAuditEvent } from '../audit/index.ts';
import { readStoreBillingFacts, recordStoreLock, type StoreLockReason } from '../stores/index.ts';
import type { BillingGateway, BillingNotifier, GatewayCharge } from '../../billing-gateway.ts';

export type { BillingNotice, BillingNotifier } from '../../billing-gateway.ts';
import {
  addCalendarMonths,
  calculatePeriodEnd,
  findDueDunningStep,
  formatInvoiceNumber,
  PRICE_LOCK_MONTHS,
  readPlanPrice,
  type BillingPeriod,
  type BillingPlan,
  type BillingPlanId,
  type DunningStep,
} from './rules.ts';
import {
  billingCharges,
  billingInvoiceLines,
  billingInvoices,
  billingPaymentMethods,
  billingPlans,
  storeSubscriptions,
} from './schema.ts';

/** A store's subscription as the engine reads it. */
export type StoreSubscription = typeof storeSubscriptions.$inferSelect;

/** An invoice as the engine reads it. */
export type BillingInvoice = typeof billingInvoices.$inferSelect;

/** The plan the pause asks for (screen 92: "Pause for $9/mo"). */
const PAUSE_PLAN: BillingPlanId = 'pause';

/**
 * Reads a plan as it is published.
 *
 * @param tx - Any transaction (plans are public).
 * @param planId - The plan.
 * @returns The plan.
 * @throws Error when the plan does not exist (the migration seeds them all).
 */
export async function readBillingPlan(
  tx: TenantTransaction,
  planId: BillingPlanId,
): Promise<BillingPlan> {
  const [plan] = await tx
    .select({
      id: billingPlans.id,
      monthlyCents: billingPlans.monthlyCents,
      yearlyCents: billingPlans.yearlyCents,
      trialDays: billingPlans.trialDays,
      staffSeats: billingPlans.staffSeats,
      locations: billingPlans.locations,
    })
    .from(billingPlans)
    .where(eq(billingPlans.id, planId));
  if (!plan) throw new Error(`Billing plan ${planId} is missing.`);
  return plan;
}

/**
 * Starts a store's subscription when its setup is done: its trial, on the plan chosen in
 * screen 05, at the plan's price kept for 12 months. A store that has one keeps it.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @param now - The current time.
 * @returns The subscription, or null for a store still in setup or archived.
 * @see readStoreBillingFacts - the store's plan and trial.
 */
export async function ensureStoreSubscription(
  tx: TenantTransaction,
  storeId: string,
  now: Date,
): Promise<StoreSubscription | null> {
  const [existing] = await tx
    .select()
    .from(storeSubscriptions)
    .where(eq(storeSubscriptions.storeId, storeId));
  if (existing) return existing;
  const store = await readStoreBillingFacts(tx, storeId);
  if (store?.setupStep !== 'done' || store.archivedAt) return null;
  const plan = await readBillingPlan(tx, store.plan ?? 'basic');
  const period: BillingPeriod = store.billingInterval ?? 'monthly';
  const trialEndsAt =
    store.trialEndsAt ?? new Date(now.getTime() + plan.trialDays * 24 * 60 * 60 * 1000);
  const [created] = await tx
    .insert(storeSubscriptions)
    .values({
      storeId,
      accountId: store.accountId,
      planId: plan.id,
      period,
      status: 'trial',
      priceCents: readPlanPrice(plan, period),
      priceLockedUntil: addCalendarMonths(now, PRICE_LOCK_MONTHS),
      trialEndsAt,
    })
    .onConflictDoNothing()
    .returning();
  return created ?? (await readLockedSubscription(tx, storeId));
}

/**
 * Reads a subscription and locks its row for the rest of the transaction.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns The subscription, or null.
 */
async function readLockedSubscription(
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreSubscription | null> {
  const [row] = await tx
    .select()
    .from(storeSubscriptions)
    .where(eq(storeSubscriptions.storeId, storeId))
    .for('update');
  return row ?? null;
}

/**
 * Finds the card to charge for a subscription: its own, else the account's default.
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @returns The card, or null when the account has none.
 */
async function findChargeableCard(
  tx: TenantTransaction,
  subscription: StoreSubscription,
): Promise<typeof billingPaymentMethods.$inferSelect | null> {
  const rows = await tx
    .select()
    .from(billingPaymentMethods)
    .where(eq(billingPaymentMethods.accountId, subscription.accountId))
    .orderBy(desc(billingPaymentMethods.isDefault), desc(billingPaymentMethods.createdAt));
  return rows.find((card) => card.id === subscription.paymentMethodId) ?? rows[0] ?? null;
}

/**
 * Issues an invoice for a store's period: its plan line, and any other lines given.
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @param period - The period billed.
 * @param period.start - Its start.
 * @param period.end - Its end.
 * @param lines - The lines (plan, apps, proration), in cents.
 * @param now - The current time.
 * @returns The invoice.
 */
export async function createInvoice(
  tx: TenantTransaction,
  subscription: StoreSubscription,
  period: { readonly start: Date; readonly end: Date },
  lines: readonly {
    readonly kind: 'plan' | 'app' | 'proration' | 'credit';
    readonly details: Record<string, string>;
    readonly amountCents: number;
  }[],
  now: Date,
): Promise<BillingInvoice> {
  const [sequence] = await tx.execute<{ next: string }>(
    sql`select nextval('billing_invoice_number_seq') as next`,
  );
  const totalCents = Math.max(
    lines.reduce((sum, line) => sum + line.amountCents, 0),
    0,
  );
  const [invoice] = await tx
    .insert(billingInvoices)
    .values({
      number: formatInvoiceNumber(now.getUTCFullYear(), Number(sequence?.next ?? 0)),
      accountId: subscription.accountId,
      storeId: subscription.storeId,
      status: 'open',
      totalCents,
      periodStart: period.start,
      periodEnd: period.end,
    })
    .returning();
  if (!invoice) throw new Error('Invoice was not created.');
  if (lines.length > 0) {
    await tx.insert(billingInvoiceLines).values(
      lines.map((line) => ({
        invoiceId: invoice.id,
        accountId: subscription.accountId,
        kind: line.kind,
        details: line.details,
        amountCents: line.amountCents,
      })),
    );
  }
  return invoice;
}

/**
 * Charges an open invoice once more: a new attempt with its own idempotency key, then the
 * invoice paid, or marked failed (the dunning schedule counts from its first failure).
 *
 * @param tx - The account's transaction.
 * @param gateway - The gateway.
 * @param invoice - The invoice.
 * @param subscription - Its subscription (for the card).
 * @param now - The current time.
 * @returns What the charge did, or null when the account has no card (nothing tried).
 */
export async function runInvoiceCharge(
  tx: TenantTransaction,
  gateway: BillingGateway,
  invoice: BillingInvoice,
  subscription: StoreSubscription,
  now: Date,
): Promise<GatewayCharge | null> {
  if (invoice.status !== 'open') return null;
  if (invoice.totalCents === 0) {
    await tx
      .update(billingInvoices)
      .set({ status: 'paid', paidAt: now })
      .where(eq(billingInvoices.id, invoice.id));
    return { status: 'succeeded', ref: 'free', declineCode: null, actionUrl: null };
  }
  const card = await findChargeableCard(tx, subscription);
  if (!card) return null;
  const [tried] = await tx
    .select({ total: count() })
    .from(billingCharges)
    .where(eq(billingCharges.invoiceId, invoice.id));
  const attempt = (tried?.total ?? 0) + 1;
  const idempotencyKey = `invoice:${invoice.id}:${String(attempt)}`;
  const charge = await gateway.chargeCard({
    customerRef: card.customerRef,
    methodRef: card.methodRef,
    amountCents: invoice.totalCents,
    currency: invoice.currency,
    idempotencyKey,
    description: invoice.number,
  });
  await tx.insert(billingCharges).values({
    invoiceId: invoice.id,
    accountId: invoice.accountId,
    attempt,
    idempotencyKey,
    gateway: gateway.id,
    gatewayRef: charge.ref,
    status: charge.status,
    declineCode: charge.declineCode,
    actionUrl: charge.actionUrl,
    amountCents: invoice.totalCents,
  });
  await tx
    .update(billingInvoices)
    .set(
      charge.status === 'succeeded'
        ? { status: 'paid', paidAt: now }
        : { failedAt: invoice.failedAt ?? now },
    )
    .where(eq(billingInvoices.id, invoice.id));
  return charge;
}

/**
 * Starts a paid period: the subscription active (or paused, on the pause plan) for the
 * invoice's period, and the store opened if billing had closed it (recorded in its log).
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @param invoice - The invoice just paid.
 * @param now - The current time.
 */
async function startPaidPeriod(
  tx: TenantTransaction,
  subscription: StoreSubscription,
  invoice: BillingInvoice,
  now: Date,
): Promise<void> {
  const paused = subscription.planId === PAUSE_PLAN;
  await tx
    .update(storeSubscriptions)
    .set({
      status: paused ? 'paused' : 'active',
      periodStart: invoice.periodStart,
      periodEnd: invoice.periodEnd,
      updatedAt: now,
    })
    .where(eq(storeSubscriptions.storeId, subscription.storeId));
  await recordStoreLock(tx, subscription.storeId, paused ? 'paused' : null, now);
  // A store billing had locked opens again (P5-14: in its activity log, by "System").
  if (subscription.status === 'locked') {
    await recordSystemAuditEvent(tx, {
      accountId: subscription.accountId,
      storeIds: [subscription.storeId],
      action: 'billing.storeUnlocked',
      details: { invoice: invoice.number },
    });
  }
}

/**
 * Closes a store for its subscription; an ending is recorded in its log.
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @param status - The subscription's new status.
 * @param reason - Why the store closes.
 * @param now - The current time.
 */
async function closeStore(
  tx: TenantTransaction,
  subscription: StoreSubscription,
  status: 'locked' | 'cancelled',
  reason: StoreLockReason,
  now: Date,
): Promise<void> {
  await tx
    .update(storeSubscriptions)
    .set({ status, updatedAt: now })
    .where(eq(storeSubscriptions.storeId, subscription.storeId));
  await recordStoreLock(tx, subscription.storeId, reason, now);
  // The lock itself is in the log through its notice; an ending has none (P5-14).
  if (status === 'cancelled') {
    await recordSystemAuditEvent(tx, {
      accountId: subscription.accountId,
      storeIds: [subscription.storeId],
      action: 'billing.subscriptionEnded',
    });
  }
}

/**
 * Issues the invoice of a period that starts on a date: the plan's price, less any credit a
 * downgrade left (taken off the subscription as it is used).
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @param start - The period's start.
 * @param now - The current time.
 * @returns The invoice.
 * @see createInvoice - the invoice and its lines.
 */
async function createPeriodInvoice(
  tx: TenantTransaction,
  subscription: StoreSubscription,
  start: Date,
  now: Date,
): Promise<BillingInvoice> {
  const credit = Math.min(subscription.creditCents, subscription.priceCents);
  if (credit > 0) {
    await tx
      .update(storeSubscriptions)
      .set({ creditCents: subscription.creditCents - credit })
      .where(eq(storeSubscriptions.storeId, subscription.storeId));
  }
  return createInvoice(
    tx,
    subscription,
    { start, end: calculatePeriodEnd(start, subscription.period) },
    [
      {
        kind: 'plan',
        details: { plan: subscription.planId, period: subscription.period },
        amountCents: subscription.priceCents,
      },
      ...(credit > 0 ? [{ kind: 'credit' as const, details: {}, amountCents: -credit }] : []),
    ],
    now,
  );
}

/**
 * Bills the period that starts now (or at the trial's or period's end) and charges it: paid,
 * the period starts; refused, the subscription is past due and the dunning schedule starts.
 *
 * @param tx - The account's transaction.
 * @param gateway - The gateway.
 * @param subscription - The subscription.
 * @param start - The period's start.
 * @param now - The current time.
 * @param notify - Where the owner is told.
 */
async function startBilledPeriod(
  tx: TenantTransaction,
  gateway: BillingGateway,
  subscription: StoreSubscription,
  start: Date,
  now: Date,
  notify: BillingNotifier,
): Promise<void> {
  const invoice = await createPeriodInvoice(tx, subscription, start, now);
  const charge = await runInvoiceCharge(tx, gateway, invoice, subscription, now);
  if (charge?.status === 'succeeded') {
    await startPaidPeriod(tx, subscription, invoice, now);
    await notify({ kind: 'paid', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
    return;
  }
  await tx
    .update(storeSubscriptions)
    .set({ status: 'pastDue', updatedAt: now })
    .where(eq(storeSubscriptions.storeId, subscription.storeId));
  await tx
    .update(billingInvoices)
    .set({ failedAt: now, dunningSteps: 1 })
    .where(eq(billingInvoices.id, invoice.id));
  await notify({ kind: 'failed', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
}

/**
 * The account and store a notice is about.
 *
 * @param subscription - The subscription.
 * @returns Its account and store.
 */
function readNoticeTarget(subscription: StoreSubscription): {
  readonly accountId: string;
  readonly storeId: string;
} {
  return { accountId: subscription.accountId, storeId: subscription.storeId };
}

/**
 * Reads a subscription's oldest open invoice.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns The invoice, or null.
 */
export async function findOpenInvoice(
  tx: TenantTransaction,
  storeId: string,
): Promise<BillingInvoice | null> {
  const [invoice] = await tx
    .select()
    .from(billingInvoices)
    .where(and(eq(billingInvoices.storeId, storeId), eq(billingInvoices.status, 'open')))
    .orderBy(asc(billingInvoices.createdAt))
    .limit(1);
  return invoice ?? null;
}

/**
 * Takes the dunning step due for a past-due subscription: tell the owner, try the card again,
 * or close the store.
 *
 * @param tx - The account's transaction.
 * @param gateway - The gateway.
 * @param subscription - The subscription.
 * @param now - The current time.
 * @param notify - Where the owner is told.
 * @returns The step taken, or null.
 * @see findDueDunningStep - the schedule.
 */
async function runDunningStep(
  tx: TenantTransaction,
  gateway: BillingGateway,
  subscription: StoreSubscription,
  now: Date,
  notify: BillingNotifier,
): Promise<DunningStep | null> {
  const invoice = await findOpenInvoice(tx, subscription.storeId);
  if (!invoice) return null;
  const due = findDueDunningStep(invoice.failedAt ?? now, invoice.dunningSteps, now);
  if (!due) return null;
  await tx
    .update(billingInvoices)
    .set({ dunningSteps: due.index + 1, failedAt: invoice.failedAt ?? now })
    .where(eq(billingInvoices.id, invoice.id));
  if (due.step === 'retry') {
    const charge = await runInvoiceCharge(tx, gateway, invoice, subscription, now);
    if (charge?.status === 'succeeded') {
      const [paid] = await tx
        .select()
        .from(billingInvoices)
        .where(eq(billingInvoices.id, invoice.id));
      if (paid) await startPaidPeriod(tx, subscription, paid, now);
      await notify({ kind: 'paid', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
    } else {
      await notify(
        {
          kind: 'retryFailed',
          ...readNoticeTarget(subscription),
          invoiceId: invoice.id,
        },
        tx,
      );
    }
  } else if (due.step === 'lock') {
    await closeStore(tx, subscription, 'locked', 'unpaid', now);
    await notify({ kind: 'locked', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
  } else {
    await notify({ kind: 'failed', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
  }
  return due.step;
}

/**
 * Moves one store's subscription on, as time requires: the trial's end, a period's end (its
 * renewal, cancellation or pause), or the next dunning step. Nothing happens when nothing is due.
 *
 * @param tx - The account's transaction.
 * @param gateway - The gateway.
 * @param storeId - The store.
 * @param now - The current time.
 * @param notify - Where the owner is told.
 * @returns What happened: `trial`, `renewed`, `cancelled`, `paused`, a dunning step, or `none`.
 */
export async function runSubscriptionStep(
  tx: TenantTransaction,
  gateway: BillingGateway,
  storeId: string,
  now: Date,
  notify: BillingNotifier,
): Promise<string> {
  const subscription = await readLockedSubscription(tx, storeId);
  if (!subscription) return 'none';
  const isEnded = (at: Date | null) => at !== null && at.getTime() <= now.getTime();
  if (subscription.status === 'trial' && isEnded(subscription.trialEndsAt)) {
    if (subscription.cancelAtPeriodEnd) {
      await closeStore(tx, subscription, 'cancelled', 'cancelled', now);
      return 'cancelled';
    }
    const card = await findChargeableCard(tx, subscription);
    if (!card) {
      await closeStore(tx, subscription, 'locked', 'trialEnded', now);
      await notify({ kind: 'trialEnded', ...readNoticeTarget(subscription), invoiceId: null }, tx);
      return 'trialEnded';
    }
    await startBilledPeriod(
      tx,
      gateway,
      subscription,
      subscription.trialEndsAt ?? now,
      now,
      notify,
    );
    return 'trial';
  }
  if (
    (subscription.status === 'active' || subscription.status === 'paused') &&
    isEnded(subscription.periodEnd)
  ) {
    const start = subscription.periodEnd ?? now;
    if (subscription.cancelAtPeriodEnd) {
      await closeStore(tx, subscription, 'cancelled', 'cancelled', now);
      return 'cancelled';
    }
    if (subscription.pauseAtPeriodEnd) {
      const pause = await readBillingPlan(tx, PAUSE_PLAN);
      const [paused] = await tx
        .update(storeSubscriptions)
        .set({
          planId: PAUSE_PLAN,
          period: 'monthly',
          priceCents: pause.monthlyCents,
          pauseAtPeriodEnd: false,
          updatedAt: now,
        })
        .where(eq(storeSubscriptions.storeId, storeId))
        .returning();
      if (paused) await startBilledPeriod(tx, gateway, paused, start, now, notify);
      return 'paused';
    }
    await startBilledPeriod(tx, gateway, subscription, start, now, notify);
    return 'renewed';
  }
  if (subscription.status === 'pastDue') {
    return (await runDunningStep(tx, gateway, subscription, now, notify)) ?? 'none';
  }
  return 'none';
}

/**
 * Pays what a closed or past-due store owes, at once (a new card, or the owner's "Retry"): the
 * open invoice charged; a store closed by its trial or a cancellation billed for a period
 * starting now. Paid, the store opens.
 *
 * @param tx - The account's transaction.
 * @param gateway - The gateway.
 * @param storeId - The store.
 * @param now - The current time.
 * @param notify - Where the owner is told.
 * @returns What the charge did, or null when nothing was owed or no card is saved.
 */
export async function runSubscriptionPayment(
  tx: TenantTransaction,
  gateway: BillingGateway,
  storeId: string,
  now: Date,
  notify: BillingNotifier,
): Promise<GatewayCharge | null> {
  const subscription = await readLockedSubscription(tx, storeId);
  if (!subscription) return null;
  const open = await findOpenInvoice(tx, storeId);
  if (open) {
    const charge = await runInvoiceCharge(tx, gateway, open, subscription, now);
    if (charge?.status === 'succeeded') {
      const [paid] = await tx.select().from(billingInvoices).where(eq(billingInvoices.id, open.id));
      if (paid) await startPaidPeriod(tx, subscription, paid, now);
      await notify({ kind: 'paid', ...readNoticeTarget(subscription), invoiceId: open.id }, tx);
    }
    return charge;
  }
  if (subscription.status !== 'locked' && subscription.status !== 'cancelled') return null;
  const card = await findChargeableCard(tx, subscription);
  if (!card) return null;
  const reopened = { ...subscription, cancelAtPeriodEnd: false };
  await tx
    .update(storeSubscriptions)
    .set({ cancelAtPeriodEnd: false, updatedAt: now })
    .where(eq(storeSubscriptions.storeId, storeId));
  const invoice = await createPeriodInvoice(tx, reopened, now, now);
  const charge = await runInvoiceCharge(tx, gateway, invoice, reopened, now);
  if (charge?.status === 'succeeded') {
    await startPaidPeriod(tx, reopened, invoice, now);
    await notify({ kind: 'paid', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
  } else {
    // The new invoice stays open for the next try; the store stays closed.
    await tx
      .update(billingInvoices)
      .set({ dunningSteps: 1 })
      .where(eq(billingInvoices.id, invoice.id));
  }
  return charge;
}

/** What a webhook did to a charge. */
export type WebhookChargeResult = 'unknown' | 'unchanged' | 'paid' | 'failed' | 'pending';

/**
 * Records what the gateway says became of a charge that waited for the bank: the attempt takes
 * its new state and, once paid, its invoice is paid and its period starts (the store opens).
 * Under the subscription's lock, so a webhook sent twice, or with a retry, pays once.
 *
 * @param tx - The account's transaction.
 * @param storeId - The charge's store.
 * @param gatewayId - The gateway the webhook came from.
 * @param charge - What the gateway says now.
 * @param now - The current time.
 * @param notify - Where the owner is told.
 * @returns What changed: `unknown` for a charge not found, `unchanged` for one already settled
 *   (or an invoice no longer open), else the charge's new state.
 * @see runInvoiceCharge - the attempt.
 */
export async function recordWebhookCharge(
  tx: TenantTransaction,
  storeId: string,
  gatewayId: string,
  charge: GatewayCharge,
  now: Date,
  notify: BillingNotifier,
): Promise<WebhookChargeResult> {
  const subscription = await readLockedSubscription(tx, storeId);
  const [attempt] = await tx
    .select()
    .from(billingCharges)
    .where(and(eq(billingCharges.gateway, gatewayId), eq(billingCharges.gatewayRef, charge.ref)));
  if (!subscription || !attempt) return 'unknown';
  if (attempt.status === 'succeeded' || attempt.status === charge.status) return 'unchanged';
  await tx
    .update(billingCharges)
    .set({ status: charge.status, declineCode: charge.declineCode, actionUrl: charge.actionUrl })
    .where(eq(billingCharges.id, attempt.id));
  if (charge.status === 'failed') return 'failed';
  if (charge.status === 'requiresAction') return 'pending';
  const [invoice] = await tx
    .select()
    .from(billingInvoices)
    .where(eq(billingInvoices.id, attempt.invoiceId));
  if (invoice?.status !== 'open') return 'unchanged';
  const [paid] = await tx
    .update(billingInvoices)
    .set({ status: 'paid', paidAt: now })
    .where(eq(billingInvoices.id, invoice.id))
    .returning();
  if (paid) await startPaidPeriod(tx, subscription, paid, now);
  await notify({ kind: 'paid', ...readNoticeTarget(subscription), invoiceId: invoice.id }, tx);
  return 'paid';
}
