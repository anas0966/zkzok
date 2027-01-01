/**
 * Changing a store's subscription (P5-12, screen 92): what a new plan or billing period costs
 * today (the unused part of the period comes back, the new plan is charged for the rest), and
 * what the store must remove first (staff or locations past the new plan's limits); the change
 * itself; and cancelling, resuming or pausing at the period's end. All of it on the server, in
 * the account's transaction with the subscription's row locked. Needs `settings: edit`.
 * @module billing
 */
import type { TenantTransaction } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { countStoreLocations } from '../inventory/index.ts';
import { countStoreStaff } from '../permissions/index.ts';
import { recordStoreLock, recordStorePlan } from '../stores/index.ts';
import {
  createInvoice,
  readBillingPlan,
  runInvoiceCharge,
  type BillingNotifier,
  type StoreSubscription,
} from './engine.ts';
import type { BillingGateway } from './gateway.ts';
import {
  addCalendarMonths,
  BillingError,
  calculatePeriodEnd,
  calculateProration,
  listPlanExcess,
  PRICE_LOCK_MONTHS,
  readPlanPrice,
  SUBSCRIBABLE_PLAN_IDS,
  type BillingPeriod,
  type BillingPlan,
  type BillingPlanId,
} from './rules.ts';
import { storeSubscriptions } from './schema.ts';
import { runInBillingScope } from './service.ts';
import type { DatabaseClient } from '@zkzok/db';

/** The plan and billing period a store moves to. */
export interface PlanChangeInput {
  readonly planId: BillingPlanId;
  readonly period: BillingPeriod;
}

/** What a change costs and what it asks of the store (screen 92's preview). */
export interface PlanChangePreview {
  readonly plan: BillingPlan;
  readonly period: BillingPeriod;
  /** The unused part of what was paid, given back. */
  readonly creditCents: number;
  /** The new plan for the rest of the period (or a whole new period). */
  readonly chargeCents: number;
  /** What is charged now: the charge less the credit, never below zero. */
  readonly dueTodayCents: number;
  /** What each period costs afterwards. */
  readonly thenCents: number;
  /** What passes the new plan's limits, to remove first. */
  readonly excess: readonly {
    readonly limit: 'staffSeats' | 'locations';
    readonly excess: number;
  }[];
}

/**
 * Checks a plan change's input: a plan a store may subscribe to (the period is typed).
 *
 * @param input - The plan and period.
 * @returns The input.
 * @throws BillingError `VALIDATION` (`planId`).
 */
function parsePlanChange(input: PlanChangeInput): PlanChangeInput {
  if (!(SUBSCRIBABLE_PLAN_IDS as readonly string[]).includes(input.planId)) {
    throw new BillingError('VALIDATION', 'planId');
  }
  return input;
}

/**
 * Works out a change for a subscription, as it stands in the transaction.
 *
 * @param tx - The account's transaction.
 * @param subscription - The subscription.
 * @param input - The plan and period.
 * @param now - The current time.
 * @returns The preview.
 * @see calculateProration - the arithmetic.
 */
async function buildPlanChangePreview(
  tx: TenantTransaction,
  subscription: StoreSubscription,
  input: PlanChangeInput,
  now: Date,
): Promise<PlanChangePreview> {
  const plan = await readBillingPlan(tx, input.planId);
  const thenCents = readPlanPrice(plan, input.period);
  const [staffSeats, locations] = await Promise.all([
    countStoreStaff(tx, subscription.storeId),
    countStoreLocations(tx, subscription.storeId),
  ]);
  const excess = listPlanExcess(plan, { staffSeats, locations });
  const billed =
    (subscription.status === 'active' || subscription.status === 'paused') &&
    subscription.periodStart !== null &&
    subscription.periodEnd !== null;
  if (!billed) {
    // In trial (or closed), nothing was paid for this period: the new price applies from the
    // next charge.
    return {
      plan,
      period: input.period,
      creditCents: 0,
      chargeCents: 0,
      dueTodayCents: 0,
      thenCents,
      excess,
    };
  }
  const samePeriod = input.period === subscription.period;
  const { creditCents, chargeCents } = calculateProration({
    paidCents: subscription.priceCents,
    newCents: thenCents,
    periodStart: subscription.periodStart ?? now,
    periodEnd: subscription.periodEnd ?? now,
    now,
  });
  // A new billing period starts now and is charged whole.
  const charge = samePeriod ? chargeCents : thenCents;
  return {
    plan,
    period: input.period,
    creditCents,
    chargeCents: charge,
    dueTodayCents: Math.max(charge - creditCents - subscription.creditCents, 0),
    thenCents,
    excess,
  };
}

/**
 * Previews a plan change (screen 92): today's charge, the period's price after, and what must
 * be removed first.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: edit).
 * @param storeId - The store.
 * @param input - The plan and period.
 * @param now - The current time.
 * @returns The preview.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function readPlanChangePreview(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: PlanChangeInput,
  now: Date = new Date(),
): Promise<PlanChangePreview> {
  const parsed = parsePlanChange(input);
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    (tx, subscription) => buildPlanChangePreview(tx, subscription, parsed, now),
    now,
  );
}

/**
 * Reads a subscription and locks its row for the rest of the transaction.
 *
 * @param tx - The account's transaction.
 * @param storeId - The store.
 * @returns The subscription.
 * @throws BillingError `NOT_FOUND`.
 */
async function readSubscriptionForChange(
  tx: TenantTransaction,
  storeId: string,
): Promise<StoreSubscription> {
  const [row] = await tx
    .select()
    .from(storeSubscriptions)
    .where(eq(storeSubscriptions.storeId, storeId))
    .for('update');
  if (!row) throw new BillingError('NOT_FOUND');
  return row;
}

/**
 * Moves a store to another plan or billing period, now. In a paid period the difference is
 * charged at once (or kept as credit for the next invoices when the new plan costs less); a
 * new billing period starts now. The store must fit the new plan's limits first.
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param userId - Who changes it (needs settings: edit).
 * @param storeId - The store.
 * @param input - The plan and period.
 * @param notify - Where the owner is told of a charge.
 * @param now - The current time.
 * @returns The subscription after the change.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `NOT_ALLOWED`
 *   (closed or past due: pay first), `PLAN_LIMIT` (`staffSeats` or `locations`),
 *   `NO_PAYMENT_METHOD`, `PAYMENT_FAILED`.
 * @see readPlanChangePreview - the same arithmetic, shown first.
 */
export async function updateStorePlan(
  client: DatabaseClient,
  gateway: BillingGateway,
  userId: string,
  storeId: string,
  input: PlanChangeInput,
  notify: BillingNotifier,
  now: Date = new Date(),
): Promise<StoreSubscription> {
  const parsed = parsePlanChange(input);
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    async (tx) => {
      const subscription = await readSubscriptionForChange(tx, storeId);
      if (
        subscription.status !== 'trial' &&
        subscription.status !== 'active' &&
        subscription.status !== 'paused'
      ) {
        throw new BillingError('NOT_ALLOWED');
      }
      const preview = await buildPlanChangePreview(tx, subscription, parsed, now);
      const [firstExcess] = preview.excess;
      if (firstExcess) throw new BillingError('PLAN_LIMIT', firstExcess.limit);
      const samePeriod = parsed.period === subscription.period;
      const billed = subscription.status !== 'trial';
      let creditCents = subscription.creditCents;
      if (billed && (preview.chargeCents > 0 || preview.creditCents > 0)) {
        const usedCredit = Math.min(
          creditCents,
          Math.max(preview.chargeCents - preview.creditCents, 0),
        );
        const invoice = await createInvoice(
          tx,
          subscription,
          {
            start: now,
            end: samePeriod
              ? (subscription.periodEnd ?? now)
              : calculatePeriodEnd(now, parsed.period),
          },
          [
            {
              kind: 'proration',
              details: { plan: parsed.planId, period: parsed.period },
              amountCents: preview.chargeCents,
            },
            {
              kind: 'credit',
              details: { plan: subscription.planId },
              amountCents: -preview.creditCents,
            },
            ...(usedCredit > 0
              ? [{ kind: 'credit' as const, details: {}, amountCents: -usedCredit }]
              : []),
          ],
          now,
        );
        creditCents =
          creditCents - usedCredit + Math.max(preview.creditCents - preview.chargeCents, 0);
        if (invoice.totalCents > 0) {
          const charge = await runInvoiceCharge(tx, gateway, invoice, subscription, now);
          if (!charge) throw new BillingError('NO_PAYMENT_METHOD');
          if (charge.status !== 'succeeded')
            throw new BillingError('PAYMENT_FAILED', charge.declineCode ?? undefined);
          await notify(
            {
              kind: 'paid',
              accountId: subscription.accountId,
              storeId,
              invoiceId: invoice.id,
            },
            tx,
          );
        } else {
          await runInvoiceCharge(tx, gateway, invoice, subscription, now);
        }
      }
      const [changed] = await tx
        .update(storeSubscriptions)
        .set({
          planId: parsed.planId,
          period: parsed.period,
          status: subscription.status === 'paused' ? 'active' : subscription.status,
          priceCents: preview.thenCents,
          priceLockedUntil: addCalendarMonths(now, PRICE_LOCK_MONTHS),
          creditCents,
          pauseAtPeriodEnd: false,
          ...(billed && !samePeriod
            ? { periodStart: now, periodEnd: calculatePeriodEnd(now, parsed.period) }
            : {}),
          updatedAt: now,
        })
        .where(eq(storeSubscriptions.storeId, storeId))
        .returning();
      if (!changed) throw new BillingError('NOT_FOUND');
      // A paused store is open again on its new plan.
      if (subscription.status === 'paused') await recordStoreLock(tx, storeId, null, now);
      await recordStorePlan(
        tx,
        storeId,
        parsed.planId as Exclude<BillingPlanId, 'pause'>,
        parsed.period,
      );
      return changed;
    },
    now,
  );
}

/**
 * Sets what happens at the period's end: the store closes (cancel), pays the pause plan and
 * closes (pause), or carries on (resume, undoing either).
 *
 * @param client - The database client.
 * @param userId - Who decides (needs settings: edit).
 * @param storeId - The store.
 * @param choice - `cancel`, `pause` or `resume`.
 * @param now - The current time.
 * @returns The subscription after it.
 * @throws BillingError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `NOT_ALLOWED` (pause only from a
 *   paid period; nothing to resume from a closed store: it pays instead).
 */
export async function scheduleSubscriptionEnd(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  choice: 'cancel' | 'pause' | 'resume',
  now: Date = new Date(),
): Promise<StoreSubscription> {
  return runInBillingScope(
    client,
    userId,
    storeId,
    'edit',
    async (tx) => {
      const subscription = await readSubscriptionForChange(tx, storeId);
      const running = subscription.status === 'trial' || subscription.status === 'active';
      if (!running || (choice === 'pause' && subscription.status !== 'active')) {
        throw new BillingError('NOT_ALLOWED');
      }
      const [changed] = await tx
        .update(storeSubscriptions)
        .set({
          cancelAtPeriodEnd: choice === 'cancel',
          pauseAtPeriodEnd: choice === 'pause',
          updatedAt: now,
        })
        .where(eq(storeSubscriptions.storeId, storeId))
        .returning();
      if (!changed) throw new BillingError('NOT_FOUND');
      return changed;
    },
    now,
  );
}
