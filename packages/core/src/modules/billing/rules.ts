/**
 * The billing module's pure rules (P5-12, ADR-0035): plans and their limits, billing periods,
 * the prorated difference when a plan changes, the dunning schedule after a failed charge,
 * and what a store must remove before a smaller plan. No database here: the services and the
 * admin's screens share these.
 * @module billing
 */
import { ServiceError } from '../../errors.ts';

/** Why a billing request was refused. */
export type BillingErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'NO_PAYMENT_METHOD'
  | 'PLAN_LIMIT'
  | 'NOT_ALLOWED';

/** A refused billing request. */
export class BillingError extends ServiceError<BillingErrorCode> {}

/** The plans a store may choose; `pause` is only what a paused store pays. */
export const BILLING_PLAN_IDS = ['basic', 'pro', 'advanced', 'pause'] as const;

/** One plan. */
export type BillingPlanId = (typeof BILLING_PLAN_IDS)[number];

/** The plans a store may subscribe to (not `pause`). */
export const SUBSCRIBABLE_PLAN_IDS = [
  'basic',
  'pro',
  'advanced',
] as const satisfies readonly BillingPlanId[];

/** How a plan is billed. */
export type BillingPeriod = 'monthly' | 'yearly';

/** A plan's prices and limits; a limit of `null` is unlimited. */
export interface BillingPlan {
  readonly id: BillingPlanId;
  readonly monthlyCents: number;
  readonly yearlyCents: number;
  readonly trialDays: number;
  readonly staffSeats: number | null;
  readonly locations: number | null;
}

/** Where a store's subscription stands. */
export const SUBSCRIPTION_STATUSES = [
  'trial',
  'active',
  'pastDue',
  'locked',
  'paused',
  'cancelled',
] as const;

/** One status. */
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * What happens on each day after a subscription's charge fails (screen 131): the owner is told
 * at once, the card is tried again on days 3 and 7, and the store is locked on day 10. Nothing
 * is ever deleted (the owner's decision, 2026-12-29).
 */
export const DUNNING_SCHEDULE = [
  { day: 0, step: 'notice' },
  { day: 3, step: 'retry' },
  { day: 7, step: 'retry' },
  { day: 10, step: 'lock' },
] as const;

/** One step of the schedule. */
export type DunningStep = (typeof DUNNING_SCHEDULE)[number]['step'];

/** How long a new price is kept for a store that subscribed at the old one (screen 130). */
export const PRICE_LOCK_MONTHS = 12;

/** Milliseconds in a day. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Adds whole months to a date the way a calendar does: the 31st becomes the last day of a
 * shorter month, and the time of day stays.
 *
 * @param date - The start.
 * @param months - How many months (may be negative).
 * @returns The new date.
 */
export function addCalendarMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const result = new Date(date);
  result.setUTCFullYear(year, month, Math.min(date.getUTCDate(), lastDay));
  return result;
}

/**
 * Finds the end of a billing period that starts on a date.
 *
 * @param start - The period's start.
 * @param period - Monthly or yearly.
 * @returns The end (the next period's start).
 * @see addCalendarMonths - the calendar arithmetic.
 */
export function calculatePeriodEnd(start: Date, period: BillingPeriod): Date {
  return addCalendarMonths(start, period === 'yearly' ? 12 : 1);
}

/**
 * Reads a plan's price for a billing period, in cents.
 *
 * @param plan - The plan.
 * @param period - Monthly or yearly.
 * @returns The price of one period.
 */
export function readPlanPrice(plan: BillingPlan, period: BillingPeriod): number {
  return period === 'yearly' ? plan.yearlyCents : plan.monthlyCents;
}

/**
 * Works out a plan change in the middle of a period (screen 92): the unused part of what was
 * paid comes back as a credit, and the new plan is charged for the rest of the period. Both
 * are rounded to the cent toward the store (credit up, charge down), so a change never costs
 * a cent more than its share.
 *
 * @param change - The prices and the period.
 * @param change.paidCents - What the current period cost.
 * @param change.newCents - What a whole period costs on the new plan.
 * @param change.periodStart - The current period's start.
 * @param change.periodEnd - Its end.
 * @param change.now - When the change happens.
 * @returns The credit for the unused part, the charge for the rest, and the remaining days.
 */
export function calculateProration(change: {
  readonly paidCents: number;
  readonly newCents: number;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly now: Date;
}): { readonly creditCents: number; readonly chargeCents: number; readonly remainingDays: number } {
  const total = change.periodEnd.getTime() - change.periodStart.getTime();
  const left = Math.min(Math.max(change.periodEnd.getTime() - change.now.getTime(), 0), total);
  const share = total > 0 ? left / total : 0;
  return {
    creditCents: Math.ceil(change.paidCents * share),
    chargeCents: Math.floor(change.newCents * share),
    remainingDays: Math.ceil(left / DAY_MS),
  };
}

/**
 * Finds the dunning step due for a failed charge: the last step whose day has come and that
 * was not taken yet.
 *
 * @param failedAt - When the first charge of the invoice failed.
 * @param stepsTaken - How many steps of the schedule were taken already.
 * @param now - The current time.
 * @returns The step and its index, or null when none is due.
 */
export function findDueDunningStep(
  failedAt: Date,
  stepsTaken: number,
  now: Date,
): { readonly step: DunningStep; readonly index: number } | null {
  const days = Math.floor((now.getTime() - failedAt.getTime()) / DAY_MS);
  let due: { step: DunningStep; index: number } | null = null;
  DUNNING_SCHEDULE.forEach((entry, index) => {
    if (index >= stepsTaken && entry.day <= days) due = { step: entry.step, index };
  });
  return due;
}

/** What a store uses that a plan limits. */
export interface PlanUsage {
  readonly staffSeats: number;
  readonly locations: number;
}

/**
 * Lists what a store uses beyond a plan's limits (screen 92 "what changes").
 *
 * @param plan - The plan.
 * @param usage - What the store uses.
 * @returns Each limit passed, with how many must go; empty when the store fits.
 */
export function listPlanExcess(
  plan: BillingPlan,
  usage: PlanUsage,
): { readonly limit: 'staffSeats' | 'locations'; readonly excess: number }[] {
  const countExcess = (limit: 'staffSeats' | 'locations') => {
    const allowed = plan[limit];
    return allowed === null ? 0 : Math.max(usage[limit] - allowed, 0);
  };
  return (['staffSeats', 'locations'] as const)
    .map((limit) => ({ limit, excess: countExcess(limit) }))
    .filter((row) => row.excess > 0);
}

/**
 * Tells whether a store may add one more of something a plan limits.
 *
 * @param plan - The store's plan.
 * @param limit - Staff seats or locations.
 * @param used - How many it has now.
 * @returns True when one more fits.
 */
export function canAddWithinPlan(
  plan: BillingPlan,
  limit: 'staffSeats' | 'locations',
  used: number,
): boolean {
  const allowed = plan[limit];
  return allowed === null || used < allowed;
}

/**
 * Formats an invoice number: the year and a sequence of at least three digits (`INV-2026-011`).
 *
 * @param year - The year it was issued.
 * @param sequence - Its number in the platform's sequence.
 * @returns The number.
 */
export function formatInvoiceNumber(year: number, sequence: number): string {
  return `INV-${String(year)}-${String(sequence).padStart(3, '0')}`;
}
