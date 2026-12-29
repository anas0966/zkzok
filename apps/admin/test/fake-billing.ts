// A store's billing in memory for the admin's jsdom tests (P5-12): its subscription, card,
// usage and invoices; a saved setup gives a card, a retry pays or is declined, a plan change is
// refused past the plan's limits or by the bank, and the end of the period can be scheduled.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** The fake billing of the store the screens open. */
export const fakeBilling: {
  subscription: Record<string, unknown>;
  card: Record<string, unknown> | null;
  openInvoice: Record<string, unknown> | null;
  lastDecline: Record<string, unknown> | null;
  invoices: Record<string, unknown>[];
  usage: { staffSeats: number; locations: number };
  excess: { limit: string; excess: number }[];
  /** What the next retry does. */
  retry: { status: string; declineCode: string | null; actionUrl: string | null };
  /** A refusal of the next plan change, if any. */
  refuseChange: string | null;
  scheduled: string[];
  changed: string[];
} = createFakeBilling();

/**
 * The billing of a store in its trial, on Pro, with no card.
 *
 * @returns The state.
 */
function createFakeBilling(): typeof fakeBilling {
  return {
    subscription: {
      planId: 'pro',
      period: 'monthly',
      status: 'trial',
      priceCents: 7900,
      creditCents: 0,
      trialEndsAt: '2027-01-12T10:00:00.000Z',
      periodEnd: null,
      cancelAtPeriodEnd: false,
      pauseAtPeriodEnd: false,
    },
    card: null,
    openInvoice: null,
    lastDecline: null,
    invoices: [],
    usage: { staffSeats: 6, locations: 3 },
    excess: [],
    retry: { status: 'succeeded', declineCode: null, actionUrl: null },
    refuseChange: null,
    scheduled: [],
    changed: [],
  };
}

/**
 * Puts the fake billing back to a store in its trial.
 *
 * @returns Nothing.
 */
export function resetFakeBilling(): void {
  Object.assign(fakeBilling, createFakeBilling());
}

const PLANS = [
  {
    id: 'basic',
    monthlyCents: 2900,
    yearlyCents: 27840,
    trialDays: 14,
    staffSeats: 1,
    locations: 2,
  },
  {
    id: 'pro',
    monthlyCents: 7900,
    yearlyCents: 75840,
    trialDays: 14,
    staffSeats: 15,
    locations: 5,
  },
  {
    id: 'advanced',
    monthlyCents: 29900,
    yearlyCents: 287040,
    trialDays: 14,
    staffSeats: null,
    locations: 10,
  },
];

/**
 * Answers the billing screens' GraphQL operations, or `null` for other operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The answer, or null.
 */
export function answerBillingGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const reply = buildGraphqlReply;
  if (query.includes('query StoreBilling')) {
    const plan = PLANS.find((one) => one.id === fakeBilling.subscription['planId']) ?? PLANS[1];
    return reply({
      storeBilling: {
        subscription: fakeBilling.subscription,
        plan: {
          id: plan?.id,
          staffSeats: plan?.staffSeats ?? null,
          locations: plan?.locations ?? null,
        },
        card: fakeBilling.card,
        openInvoice: fakeBilling.openInvoice,
        lastDecline: fakeBilling.lastDecline,
        invoices: fakeBilling.invoices,
        usage: fakeBilling.usage,
      },
    });
  }
  if (query.includes('query BillingPlans')) return reply({ billingPlans: PLANS });
  if (query.includes('query PlanChangePreview')) {
    return reply({
      planChangePreview: {
        creditCents: 1843,
        chargeCents: 2900,
        dueTodayCents: 1057,
        thenCents: variables['period'] === 'yearly' ? 27840 : 2900,
        excess: variables['planId'] === 'basic' ? fakeBilling.excess : [],
      },
    });
  }
  if (query.includes('mutation StartBillingCardSetup')) {
    return reply({ startBillingCardSetup: 'https://gateway.test/setup' });
  }
  if (query.includes('mutation SaveBillingCard')) {
    if (variables['setupRef'] === 'forged') return buildGraphqlRefusal('VALIDATION', 'setupRef');
    fakeBilling.card = { id: 'card-1', brand: 'visa', last4: '4242', expMonth: 8, expYear: 2028 };
    return reply({ saveBillingCard: { card: { last4: '4242' }, charge: null } });
  }
  if (query.includes('mutation RetryStorePayment')) {
    if (fakeBilling.retry.status === 'succeeded') fakeBilling.openInvoice = null;
    return reply({ retryStorePayment: fakeBilling.retry });
  }
  if (query.includes('mutation UpdateStorePlan')) {
    if (fakeBilling.refuseChange) return buildGraphqlRefusal(fakeBilling.refuseChange);
    fakeBilling.changed.push(`${String(variables['planId'])}:${String(variables['period'])}`);
    fakeBilling.subscription = {
      ...fakeBilling.subscription,
      planId: variables['planId'],
      period: variables['period'],
    };
    return reply({ updateStorePlan: { planId: variables['planId'], period: variables['period'] } });
  }
  if (query.includes('mutation ScheduleSubscriptionEnd')) {
    const choice = String(variables['choice']);
    fakeBilling.scheduled.push(choice);
    fakeBilling.subscription = {
      ...fakeBilling.subscription,
      cancelAtPeriodEnd: choice === 'cancel',
      pauseAtPeriodEnd: choice === 'pause',
    };
    return reply({
      scheduleSubscriptionEnd: {
        cancelAtPeriodEnd: choice === 'cancel',
        pauseAtPeriodEnd: choice === 'pause',
      },
    });
  }
  return null;
}
