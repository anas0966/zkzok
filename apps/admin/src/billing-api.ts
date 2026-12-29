/**
 * GraphQL operations of the billing screens (P5-12: 39 plan and billing, 92 change plan, 78 a
 * closed store), typed from the API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

const STORE_BILLING = parseGraphql(`
  query StoreBilling($storeId: ID!) {
    storeBilling(storeId: $storeId) {
      subscription {
        planId period status priceCents creditCents trialEndsAt periodEnd
        cancelAtPeriodEnd pauseAtPeriodEnd
      }
      plan { id staffSeats locations }
      card { id brand last4 expMonth expYear }
      openInvoice { id number totalCents }
      lastDecline { declineCode actionUrl }
      invoices { id number status totalCents currency createdAt }
      usage { staffSeats locations }
    }
  }
`);

/** A store's billing as screen 39 shows it. */
export type StoreBillingRecord = ResultOf<typeof STORE_BILLING>['storeBilling'];

const BILLING_PLANS = parseGraphql(`
  query BillingPlans { billingPlans { id monthlyCents yearlyCents trialDays staffSeats locations } }
`);

/** A plan a store may choose. */
export type BillingPlanRecord = ResultOf<typeof BILLING_PLANS>['billingPlans'][number];

/** The plans a store may choose (`advanced` and the others; not `pause`). */
export type SubscribablePlan = 'basic' | 'pro' | 'advanced';

/** A billing period. */
export type BillingPeriod = 'monthly' | 'yearly';

const PLAN_CHANGE_PREVIEW = parseGraphql(`
  query PlanChangePreview($storeId: ID!, $planId: SubscribablePlan!, $period: BillingPeriod!) {
    planChangePreview(storeId: $storeId, planId: $planId, period: $period) {
      creditCents chargeCents dueTodayCents thenCents excess { limit excess }
    }
  }
`);

/** What a plan change costs and asks (92). */
export type PlanChangePreviewRecord = ResultOf<typeof PLAN_CHANGE_PREVIEW>['planChangePreview'];

const START_CARD_SETUP = parseGraphql(`
  mutation StartBillingCardSetup($storeId: ID!) { startBillingCardSetup(storeId: $storeId) }
`);

const SAVE_CARD = parseGraphql(`
  mutation SaveBillingCard($storeId: ID!, $setupRef: String!) {
    saveBillingCard(storeId: $storeId, setupRef: $setupRef) {
      card { last4 } charge { status declineCode }
    }
  }
`);

const RETRY_PAYMENT = parseGraphql(`
  mutation RetryStorePayment($storeId: ID!) {
    retryStorePayment(storeId: $storeId) { status declineCode actionUrl }
  }
`);

/** What a charge did, as the screens tell it. */
export type BillingChargeRecord = ResultOf<typeof RETRY_PAYMENT>['retryStorePayment'];

const UPDATE_PLAN = parseGraphql(`
  mutation UpdateStorePlan($storeId: ID!, $planId: SubscribablePlan!, $period: BillingPeriod!) {
    updateStorePlan(storeId: $storeId, planId: $planId, period: $period) { planId period }
  }
`);

const SCHEDULE_END = parseGraphql(`
  mutation ScheduleSubscriptionEnd($storeId: ID!, $choice: SubscriptionEnd!) {
    scheduleSubscriptionEnd(storeId: $storeId, choice: $choice) {
      cancelAtPeriodEnd pauseAtPeriodEnd
    }
  }
`);

/**
 * The query key of a store's billing.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildBillingQueryKey(storeId: string): unknown[] {
  return ['billing', storeId];
}

/**
 * Reads a store's billing (39).
 *
 * @param storeId - The store.
 * @returns Its subscription, plan, card, usage and invoices.
 */
export async function requestStoreBilling(storeId: string): Promise<StoreBillingRecord> {
  return (await requestGraphql(STORE_BILLING, { storeId })).storeBilling;
}

/**
 * Reads the plans a store may choose, cheapest first.
 *
 * @returns The plans.
 */
export async function requestBillingPlans(): Promise<readonly BillingPlanRecord[]> {
  return (await requestGraphql(BILLING_PLANS, {})).billingPlans;
}

/**
 * Reads what moving to a plan costs today and what must be removed first (92).
 *
 * @param storeId - The store.
 * @param planId - The plan.
 * @param period - Its billing period.
 * @returns The preview.
 */
export async function requestPlanChangePreview(
  storeId: string,
  planId: SubscribablePlan,
  period: BillingPeriod,
): Promise<PlanChangePreviewRecord> {
  return (await requestGraphql(PLAN_CHANGE_PREVIEW, { storeId, planId, period })).planChangePreview;
}

/**
 * Opens the gateway's page to save the account's card.
 *
 * @param storeId - The store whose billing page it returns to.
 * @returns The page's address.
 */
export async function requestCardSetupPage(storeId: string): Promise<string> {
  return (await requestGraphql(START_CARD_SETUP, { storeId })).startBillingCardSetup;
}

/**
 * Saves the card a finished setup returned, then pays what the store owes.
 *
 * @param storeId - The store.
 * @param setupRef - The setup, as the return address carries it.
 * @returns The card's last digits, and the charge made, if any.
 * @throws GraphqlRequestError `VALIDATION` for a setup that is not this account's.
 */
export async function submitBillingCard(
  storeId: string,
  setupRef: string,
): Promise<ResultOf<typeof SAVE_CARD>['saveBillingCard']> {
  return (await requestGraphql(SAVE_CARD, { storeId, setupRef })).saveBillingCard;
}

/**
 * Pays what a closed or past-due store owes now.
 *
 * @param storeId - The store.
 * @returns What the charge did.
 */
export async function submitPaymentRetry(storeId: string): Promise<BillingChargeRecord> {
  return (await requestGraphql(RETRY_PAYMENT, { storeId })).retryStorePayment;
}

/**
 * Moves the store to a plan and period now, charging the difference.
 *
 * @param storeId - The store.
 * @param planId - The plan.
 * @param period - The period.
 * @returns Resolves once changed.
 * @throws GraphqlRequestError `PLAN_LIMIT` past the plan's limits, `PAYMENT_FAILED`.
 */
export async function submitPlanChange(
  storeId: string,
  planId: SubscribablePlan,
  period: BillingPeriod,
): Promise<void> {
  await requestGraphql(UPDATE_PLAN, { storeId, planId, period });
}

/**
 * Cancels or pauses the store at its period's end, or carries it on.
 *
 * @param storeId - The store.
 * @param choice - What happens at the period's end.
 * @returns Resolves once scheduled.
 */
export async function submitSubscriptionEnd(
  storeId: string,
  choice: 'cancel' | 'pause' | 'resume',
): Promise<void> {
  await requestGraphql(SCHEDULE_END, { storeId, choice });
}
