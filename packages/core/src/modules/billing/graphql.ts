/**
 * A store's billing in the admin's GraphQL API (P5-12, screens 39, 92 and 78): the plans, the
 * store's subscription with its card, usage and invoices, a plan change's preview, and the
 * card's setup, a payment's retry, a plan change, and cancelling, pausing or resuming. Changes
 * need `settings: edit` and are recorded in the activity log. The gateway comes from the
 * context; without it, nothing is charged.
 * @module billing
 */
import { GraphQLError } from 'graphql';
import type { BillingGateway, BillingNotifier } from '../../billing-gateway.ts';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  readPlanChangePreview,
  scheduleSubscriptionEnd,
  updateStorePlan,
  type PlanChangePreview,
} from './changes.ts';
import type { BillingInvoice, StoreSubscription } from './engine.ts';
import {
  BILLING_PLAN_IDS,
  SUBSCRIPTION_STATUSES,
  SUBSCRIBABLE_PLAN_IDS,
  type BillingPlan,
} from './rules.ts';
import {
  BILLING_READ_AREAS,
  listBillingPlans,
  readStoreBilling,
  retryStorePayment,
  saveCardFromSetup,
  startCardSetup,
  type BillingCard,
  type StoreBilling,
} from './service.ts';

const BillingPlanIdEnum = builder.enumType('BillingPlanId', {
  description: 'A plan; `pause` is only what a paused store pays.',
  values: BILLING_PLAN_IDS,
});

const SubscribablePlanEnum = builder.enumType('SubscribablePlan', {
  description: 'A plan a store may subscribe to.',
  values: SUBSCRIBABLE_PLAN_IDS,
});

const BillingPeriodEnum = builder.enumType('BillingPeriod', {
  values: ['monthly', 'yearly'] as const,
});

const SubscriptionStatusEnum = builder.enumType('SubscriptionStatus', {
  values: SUBSCRIPTION_STATUSES,
});

const SubscriptionEndEnum = builder.enumType('SubscriptionEnd', {
  description: 'What happens at the period’s end: close, pause ($9/month), or carry on.',
  values: ['cancel', 'pause', 'resume'] as const,
});

const BillingPlanType = builder.objectRef<BillingPlan>('BillingPlan').implement({
  description: 'A plan’s prices (USD cents) and limits; a limit of null is unlimited.',
  fields: (t) => ({
    id: t.field({ type: BillingPlanIdEnum, resolve: (plan) => plan.id }),
    monthlyCents: t.exposeInt('monthlyCents'),
    yearlyCents: t.exposeInt('yearlyCents'),
    trialDays: t.exposeInt('trialDays'),
    staffSeats: t.exposeInt('staffSeats', { nullable: true }),
    locations: t.exposeInt('locations', { nullable: true }),
  }),
});

const BillingCardType = builder.objectRef<BillingCard>('BillingCard').implement({
  description: 'The account’s card for subscriptions: its brand, last digits and expiry only.',
  fields: (t) => ({
    id: t.exposeID('id'),
    brand: t.exposeString('brand'),
    last4: t.exposeString('last4'),
    expMonth: t.exposeInt('expMonth'),
    expYear: t.exposeInt('expYear'),
  }),
});

const BillingInvoiceType = builder.objectRef<BillingInvoice>('BillingInvoice').implement({
  description: 'An invoice of the store’s subscription (screen 39).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeString('number'),
    status: t.exposeString('status', { description: '`open`, `paid` or `void`.' }),
    totalCents: t.exposeInt('totalCents'),
    currency: t.exposeString('currency'),
    periodStart: t.field({ type: 'DateTime', resolve: (invoice) => invoice.periodStart }),
    periodEnd: t.field({ type: 'DateTime', resolve: (invoice) => invoice.periodEnd }),
    paidAt: t.field({ type: 'DateTime', nullable: true, resolve: (invoice) => invoice.paidAt }),
    createdAt: t.field({ type: 'DateTime', resolve: (invoice) => invoice.createdAt }),
  }),
});

const StoreSubscriptionType = builder.objectRef<StoreSubscription>('StoreSubscription').implement({
  fields: (t) => ({
    planId: t.field({ type: BillingPlanIdEnum, resolve: (subscription) => subscription.planId }),
    period: t.field({ type: BillingPeriodEnum, resolve: (subscription) => subscription.period }),
    status: t.field({
      type: SubscriptionStatusEnum,
      resolve: (subscription) => subscription.status,
    }),
    priceCents: t.exposeInt('priceCents'),
    creditCents: t.exposeInt('creditCents', {
      description: 'Left by a downgrade, for the next invoices.',
    }),
    trialEndsAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (subscription) => subscription.trialEndsAt,
    }),
    periodEnd: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: (subscription) => subscription.periodEnd,
    }),
    cancelAtPeriodEnd: t.exposeBoolean('cancelAtPeriodEnd'),
    pauseAtPeriodEnd: t.exposeBoolean('pauseAtPeriodEnd'),
  }),
});

const PlanUsageType = builder.objectRef<StoreBilling['usage']>('PlanUsage').implement({
  fields: (t) => ({ staffSeats: t.exposeInt('staffSeats'), locations: t.exposeInt('locations') }),
});

const BillingDeclineType = builder
  .objectRef<NonNullable<StoreBilling['lastDecline']>>('BillingDecline')
  .implement({
    description: 'Why the bank refused the open invoice, and where it asks to confirm.',
    fields: (t) => ({
      declineCode: t.exposeString('declineCode', { nullable: true }),
      actionUrl: t.exposeString('actionUrl', { nullable: true }),
    }),
  });

const StoreBillingType = builder.objectRef<StoreBilling>('StoreBilling').implement({
  description: 'A store’s plan and billing (screen 39).',
  fields: (t) => ({
    subscription: t.field({
      type: StoreSubscriptionType,
      resolve: (billing) => billing.subscription,
    }),
    plan: t.field({ type: BillingPlanType, resolve: (billing) => billing.plan }),
    card: t.field({ type: BillingCardType, nullable: true, resolve: (billing) => billing.card }),
    openInvoice: t.field({
      type: BillingInvoiceType,
      nullable: true,
      resolve: (billing) => billing.openInvoice,
    }),
    lastDecline: t.field({
      type: BillingDeclineType,
      nullable: true,
      resolve: (billing) => billing.lastDecline,
    }),
    invoices: t.field({ type: [BillingInvoiceType], resolve: (billing) => [...billing.invoices] }),
    usage: t.field({ type: PlanUsageType, resolve: (billing) => billing.usage }),
  }),
});

const PlanExcessType = builder
  .objectRef<PlanChangePreview['excess'][number]>('PlanExcess')
  .implement({
    fields: (t) => ({ limit: t.exposeString('limit'), excess: t.exposeInt('excess') }),
  });

const PlanChangePreviewType = builder.objectRef<PlanChangePreview>('PlanChangePreview').implement({
  description: 'What a plan change costs today and asks of the store (screen 92).',
  fields: (t) => ({
    plan: t.field({ type: BillingPlanType, resolve: (preview) => preview.plan }),
    period: t.field({ type: BillingPeriodEnum, resolve: (preview) => preview.period }),
    creditCents: t.exposeInt('creditCents'),
    chargeCents: t.exposeInt('chargeCents'),
    dueTodayCents: t.exposeInt('dueTodayCents'),
    thenCents: t.exposeInt('thenCents'),
    excess: t.field({ type: [PlanExcessType], resolve: (preview) => [...preview.excess] }),
  }),
});

const BillingChargeType = builder
  .objectRef<{
    readonly status: string;
    readonly declineCode: string | null;
    readonly actionUrl: string | null;
  }>('BillingCharge')
  .implement({
    description: 'What a charge did: `succeeded`, `failed` or `requiresAction` (bank check).',
    fields: (t) => ({
      status: t.exposeString('status'),
      declineCode: t.exposeString('declineCode', { nullable: true }),
      actionUrl: t.exposeString('actionUrl', { nullable: true }),
    }),
  });

const SavedBillingCardType = builder
  .objectRef<{
    readonly card: BillingCard;
    readonly charge: {
      readonly status: string;
      readonly declineCode: string | null;
      readonly actionUrl: string | null;
    } | null;
  }>('SavedBillingCard')
  .implement({
    fields: (t) => ({
      card: t.field({ type: BillingCardType, resolve: (saved) => saved.card }),
      charge: t.field({
        type: BillingChargeType,
        nullable: true,
        resolve: (saved) => saved.charge,
      }),
    }),
  });

/**
 * Reads the billing gateway of the request.
 *
 * @param context - The request context.
 * @returns The gateway and where notices go.
 * @throws GraphQLError `UNAVAILABLE` when no gateway is configured.
 */
function requireBillingGateway(context: GraphqlContext): {
  readonly gateway: BillingGateway;
  readonly notify: BillingNotifier;
} {
  if (!context.billing) {
    throw new GraphQLError('Billing is not available.', { extensions: { code: 'UNAVAILABLE' } });
  }
  return context.billing;
}

/**
 * Adds the billing queries and mutations to the schema.
 *
 * @see createGraphqlSchema - its caller.
 */
export function registerBillingGraphql(): void {
  const readScope = requireStoreArea(BILLING_READ_AREAS, 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    billingPlans: t.field({
      type: [BillingPlanType],
      description: 'The plans a store may subscribe to, as published.',
      authScopes: { signedIn: true },
      resolve: (_root, _args, context) =>
        listBillingPlans(requireViewer(context).database).catch(rethrowAsGraphqlError),
    }),
    storeBilling: t.field({
      type: StoreBillingType,
      description: 'The store’s plan, subscription, card, usage and invoices (screen 39).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return readStoreBilling(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    planChangePreview: t.field({
      type: PlanChangePreviewType,
      description: 'What moving to a plan costs today, and what must be removed first (92).',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        planId: t.arg({ type: SubscribablePlanEnum, required: true }),
        period: t.arg({ type: BillingPeriodEnum, required: true }),
      },
      resolve: (_root, { storeId, planId, period }, context) => {
        const signedIn = requireViewer(context);
        return readPlanChangePreview(signedIn.database, signedIn.viewer.userId, storeId, {
          planId,
          period,
        }).catch(rethrowAsGraphqlError);
      },
    }),
  }));
  builder.mutationFields((t) => ({
    startBillingCardSetup: t.string({
      description: 'Opens the gateway’s page to save the account’s card; returns its address.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        const { gateway } = requireBillingGateway(context);
        const setup = await startCardSetup(
          signedIn.database,
          gateway,
          signedIn.viewer.userId,
          storeId,
          {
            email: signedIn.viewer.email,
            name: signedIn.viewer.name,
            // Back to the store's billing settings, on the admin's own origin only.
            returnUrl: `${context.appUrl}/s/${encodeURIComponent(storeId)}/settings/billing`,
          },
        ).catch(rethrowAsGraphqlError);
        return setup.url;
      },
    }),
    saveBillingCard: t.field({
      type: SavedBillingCardType,
      description: 'Saves the card a finished setup returned, then pays what the store owes.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), setupRef: t.arg.string({ required: true }) },
      resolve: (_root, { storeId, setupRef }, context) => {
        const { gateway, notify } = requireBillingGateway(context);
        return runStoreAudited(
          context,
          storeId,
          (client, userId) => saveCardFromSetup(client, gateway, userId, storeId, setupRef, notify),
          (saved) => ({ action: 'store.cardSaved', details: { last4: saved.card.last4 } }),
        );
      },
    }),
    retryStorePayment: t.field({
      type: BillingChargeType,
      description: 'Pays what a closed or past-due store owes, now, with the account’s card.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const { gateway, notify } = requireBillingGateway(context);
        return runStoreAudited(
          context,
          storeId,
          (client, userId) => retryStorePayment(client, gateway, userId, storeId, notify),
          (charge) => ({ action: 'billing.paymentRetried', details: { status: charge.status } }),
        );
      },
    }),
    updateStorePlan: t.field({
      type: StoreSubscriptionType,
      description: 'Moves the store to a plan and billing period now, charging the difference.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        planId: t.arg({ type: SubscribablePlanEnum, required: true }),
        period: t.arg({ type: BillingPeriodEnum, required: true }),
      },
      resolve: (_root, { storeId, planId, period }, context) => {
        const { gateway, notify } = requireBillingGateway(context);
        return runStoreAudited(
          context,
          storeId,
          (client, userId) =>
            updateStorePlan(client, gateway, userId, storeId, { planId, period }, notify),
          (subscription) => ({
            action: 'store.planChanged',
            details: { plan: subscription.planId, period: subscription.period },
          }),
        );
      },
    }),
    scheduleSubscriptionEnd: t.field({
      type: StoreSubscriptionType,
      description: 'Cancels or pauses the store at the period’s end, or carries it on.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        choice: t.arg({ type: SubscriptionEndEnum, required: true }),
      },
      resolve: (_root, { storeId, choice }, context) =>
        runStoreAudited(
          context,
          storeId,
          (client, userId) => scheduleSubscriptionEnd(client, userId, storeId, choice),
          () => ({ action: 'store.subscriptionScheduled', details: { choice } }),
        ),
    }),
  }));
}
