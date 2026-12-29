/**
 * The platform's billing (P5-12, screens 130 and 131): the plans with their unpublished
 * drafts, saving a draft and publishing it, the stores whose payment failed, and the
 * subscriptions' totals. Reads and writes go through the owner's functions (0100); every
 * change is written to the platform's audit log.
 * @module platform
 */
import type { DatabaseClient } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { PLATFORM_PAGE_SIZE } from './catalog.ts';
import { PlatformError } from './errors.ts';
import {
  readPageOffset,
  recordPlatformAudit,
  requirePlatformStaff,
  type PlatformPage,
} from './service.ts';

/** A plan's prices (USD cents), trial and limits; a limit of `null` is unlimited. */
export interface PlatformPlanTerms {
  readonly monthlyCents: number;
  readonly yearlyCents: number;
  readonly trialDays: number;
  readonly staffSeats: number | null;
  readonly locations: number | null;
}

/** A plan as the platform sees it (130). */
export interface PlatformBillingPlan extends PlatformPlanTerms {
  readonly id: string;
  /** The unpublished edit, or `null`. */
  readonly draft: PlatformPlanTerms | null;
  readonly publishedAt: Date;
  /** Stores in trial, active or past due on it. */
  readonly subscribers: number;
}

/** A store whose payment failed (131). */
export interface PlatformDunningRow {
  readonly storeId: string;
  readonly storeName: string;
  readonly accountId: string;
  readonly ownerEmail: string | null;
  /** `pastDue` or `locked`. */
  readonly status: string;
  readonly planId: string;
  readonly invoiceNumber: string;
  readonly totalCents: number;
  readonly failedAt: Date | null;
  readonly attempts: number;
  readonly declineCode: string | null;
}

/** The subscriptions by status, and what the paying ones bring a month. */
export interface PlatformBillingSummary {
  readonly byStatus: readonly { readonly status: string; readonly subscriptions: number }[];
  /** Active and past-due subscriptions' monthly revenue, in USD cents. */
  readonly monthlyRecurringCents: number;
}

/** A price in cents: a whole number up to $100,000. */
const CENTS = z.number().int().min(0).max(10_000_000);

/** A limit: at least one, or `null` for unlimited. */
const LIMIT = z.number().int().min(1).max(10_000).nullable();

/** A plan's draft as the platform edits it. */
const PLAN_TERMS = z.strictObject({
  monthlyCents: CENTS,
  yearlyCents: CENTS,
  trialDays: z.number().int().min(0).max(90),
  staffSeats: LIMIT,
  locations: LIMIT,
});

/** Plans' rows as the owner's function returns them. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- drizzle's execute wants an index signature.
type PlanRow = {
  id: string;
  monthly_cents: number;
  yearly_cents: number;
  trial_days: number;
  staff_seats: number | null;
  locations: number | null;
  draft: PlatformPlanTerms | null;
  published_at: string;
  subscribers: string;
};

/**
 * Lists the plans with their drafts and subscribers (130), for any staff member.
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @returns The plans, cheapest first.
 * @throws PlatformError `FORBIDDEN`.
 * @see savePlatformPlanDraft - editing one.
 */
export async function listPlatformBillingPlans(
  client: DatabaseClient,
  userId: string,
): Promise<PlatformBillingPlan[]> {
  await requirePlatformStaff(client, userId, 'read');
  const rows = await client.db.execute<PlanRow>(sql`select * from list_platform_billing_plans()`);
  return rows.map((row) => ({
    id: row.id,
    monthlyCents: row.monthly_cents,
    yearlyCents: row.yearly_cents,
    trialDays: row.trial_days,
    staffSeats: row.staff_seats,
    locations: row.locations,
    draft: row.draft,
    publishedAt: new Date(row.published_at),
    subscribers: Number(row.subscribers),
  }));
}

/**
 * Saves a plan's draft (130): what stores pay changes only once it is published.
 *
 * @param client - The database client.
 * @param userId - Who edits (ops or finance).
 * @param planId - The plan.
 * @param terms - Its new prices, trial and limits.
 * @returns The plans after the change.
 * @throws PlatformError `FORBIDDEN`, `VALIDATION` (the field) or `NOT_FOUND`.
 * @see publishPlatformPlan - publishing it.
 */
export async function savePlatformPlanDraft(
  client: DatabaseClient,
  userId: string,
  planId: string,
  terms: PlatformPlanTerms,
): Promise<PlatformBillingPlan[]> {
  await requirePlatformStaff(client, userId, 'pricing');
  const parsed = PLAN_TERMS.safeParse(terms);
  if (!parsed.success) {
    throw new PlatformError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'terms'));
  }
  if (parsed.data.yearlyCents > parsed.data.monthlyCents * 12) {
    throw new PlatformError('VALIDATION', 'yearlyCents');
  }
  const [saved] = await client.db.execute<{ save_billing_plan_draft: boolean | null }>(
    sql`select save_billing_plan_draft(${planId}, ${JSON.stringify(parsed.data)}::jsonb)`,
  );
  if (!saved?.save_billing_plan_draft) throw new PlatformError('NOT_FOUND');
  await recordPlatformAudit(client, {
    staffUserId: userId,
    action: 'billing.planDraftSaved',
    targetType: 'plan',
    targetId: planId,
    targetLabel: planId,
    details: Object.fromEntries(
      Object.entries(parsed.data).map(([key, value]) => [key, String(value)]),
    ),
  });
  return listPlatformBillingPlans(client, userId);
}

/**
 * Publishes a plan's draft (130): new subscriptions and renewals past their 12-month price
 * lock pay it; current subscribers keep their price until then.
 *
 * @param client - The database client.
 * @param userId - Who publishes (ops or finance).
 * @param planId - The plan.
 * @returns The plans after the change.
 * @throws PlatformError `FORBIDDEN`, or `INVALID_STATE` without a draft.
 * @see savePlatformPlanDraft - the draft.
 */
export async function publishPlatformPlan(
  client: DatabaseClient,
  userId: string,
  planId: string,
): Promise<PlatformBillingPlan[]> {
  await requirePlatformStaff(client, userId, 'pricing');
  const [published] = await client.db.execute<{ publish_billing_plan: boolean | null }>(
    sql`select publish_billing_plan(${planId})`,
  );
  if (!published?.publish_billing_plan) throw new PlatformError('INVALID_STATE');
  await recordPlatformAudit(client, {
    staffUserId: userId,
    action: 'billing.planPublished',
    targetType: 'plan',
    targetId: planId,
    targetLabel: planId,
  });
  return listPlatformBillingPlans(client, userId);
}

/**
 * Lists the stores whose payment failed (131), oldest failure first, for any staff member.
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @param page - The page, from 1.
 * @returns The page.
 * @throws PlatformError `FORBIDDEN`.
 */
export async function listPlatformDunning(
  client: DatabaseClient,
  userId: string,
  page: number,
): Promise<PlatformPage<PlatformDunningRow>> {
  await requirePlatformStaff(client, userId, 'read');
  const rows = await client.db.execute<{
    store_id: string;
    store_name: string;
    account_id: string;
    owner_email: string | null;
    status: string;
    plan_id: string;
    invoice_number: string;
    total_cents: number;
    failed_at: string | null;
    attempts: string;
    decline_code: string | null;
    total: string;
  }>(sql`select * from list_platform_dunning(${PLATFORM_PAGE_SIZE}, ${readPageOffset(page)})`);
  return {
    total: Number(rows[0]?.total ?? 0),
    rows: rows.map((row) => ({
      storeId: row.store_id,
      storeName: row.store_name,
      accountId: row.account_id,
      ownerEmail: row.owner_email,
      status: row.status,
      planId: row.plan_id,
      invoiceNumber: row.invoice_number,
      totalCents: row.total_cents,
      failedAt: row.failed_at ? new Date(row.failed_at) : null,
      attempts: Number(row.attempts),
      declineCode: row.decline_code,
    })),
  };
}

/**
 * Reads the subscriptions' totals (131): how many in each status, and the monthly revenue of
 * the paying ones (a yearly price counts as a twelfth).
 *
 * @param client - The database client.
 * @param userId - Who reads.
 * @returns The totals.
 * @throws PlatformError `FORBIDDEN`.
 */
export async function readPlatformBillingSummary(
  client: DatabaseClient,
  userId: string,
): Promise<PlatformBillingSummary> {
  await requirePlatformStaff(client, userId, 'read');
  const rows = await client.db.execute<{
    status: string;
    subscriptions: string;
    monthly_cents: string;
  }>(sql`select * from read_platform_billing_summary()`);
  return {
    byStatus: rows.map((row) => ({ status: row.status, subscriptions: Number(row.subscriptions) })),
    monthlyRecurringCents: rows
      .filter((row) => row.status === 'active' || row.status === 'pastDue')
      .reduce((sum, row) => sum + Number(row.monthly_cents), 0),
  };
}
