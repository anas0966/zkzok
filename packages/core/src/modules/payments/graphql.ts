/**
 * Card payments in the admin's GraphQL schema (P5-05, P5-07): a card order's payment attempts
 * on its page (orders: view), and the payouts page's reads (payouts: view).
 * @module payments
 */
import type { ProviderAmount, ProviderDispute, ProviderPayout } from '@zkzok/app-sdk/payments';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { AppModeEnum, findAppListing } from '../apps/index.ts';
import type { StoreOrder } from '../orders/index.ts';
import { PAYMENT_ATTEMPT_STATUSES, type PaymentDependencies } from './catalog.ts';
import { readStorePayoutsOverview, type PaymentAppPayouts } from './payouts.ts';
import { listOrderPaymentAttempts, type OrderPaymentAttempt } from './service.ts';

const PaymentAttemptStatusEnum = builder.enumType('PaymentAttemptStatus', {
  values: PAYMENT_ATTEMPT_STATUSES,
});

const OrderPaymentAttemptType = builder
  .objectRef<OrderPaymentAttempt>('OrderPaymentAttempt')
  .implement({
    description: 'One try to pay a card order through its payment app.',
    fields: (t) => ({
      attempt: t.exposeInt('attempt'),
      appId: t.exposeID('appId'),
      appName: t.string({
        description: 'The payment app’s name, as the App Store lists it.',
        resolve: ({ appId }) => findAppListing(appId)?.name ?? appId,
      }),
      status: t.expose('status', { type: PaymentAttemptStatusEnum }),
      failureCode: t.exposeString('failureCode', { nullable: true }),
      amount: t.exposeInt('amount'),
      currency: t.exposeString('currency'),
      createdAt: t.expose('createdAt', { type: 'DateTime' }),
      updatedAt: t.expose('updatedAt', { type: 'DateTime' }),
    }),
  });

const ProviderAmountType = builder.objectRef<ProviderAmount>('ProviderAmount').implement({
  description: 'An amount in one currency, as the provider holds it.',
  fields: (t) => ({
    amount: t.expose('amount', { type: 'MinorAmount' }),
    currency: t.exposeString('currency'),
  }),
});

const ProviderPayoutStatusEnum = builder.enumType('ProviderPayoutStatus', {
  values: ['pending', 'inTransit', 'paid', 'failed', 'canceled'] as const,
});

const ProviderPayoutType = builder.objectRef<ProviderPayout>('ProviderPayout').implement({
  description: 'A payout from the provider to the merchant’s bank (screen 70).',
  fields: (t) => ({
    id: t.exposeID('id'),
    amount: t.expose('amount', { type: 'MinorAmount' }),
    currency: t.exposeString('currency'),
    status: t.expose('status', { type: ProviderPayoutStatusEnum }),
    arrivalDate: t.expose('arrivalDate', { type: 'DateTime' }),
    destination: t.exposeString('destination', { nullable: true }),
    failureCode: t.exposeString('failureCode', { nullable: true }),
  }),
});

const ProviderDisputeStatusEnum = builder.enumType('ProviderDisputeStatus', {
  values: ['needsResponse', 'underReview', 'won', 'lost', 'closed'] as const,
});

const ProviderDisputeType = builder.objectRef<ProviderDispute>('ProviderDispute').implement({
  description: 'A dispute (chargeback) at the provider; answered in its dashboard (screen 70).',
  fields: (t) => ({
    id: t.exposeID('id'),
    amount: t.expose('amount', { type: 'MinorAmount' }),
    currency: t.exposeString('currency'),
    reason: t.exposeString('reason'),
    status: t.expose('status', { type: ProviderDisputeStatusEnum }),
    respondBy: t.expose('respondBy', { type: 'DateTime', nullable: true }),
    openedAt: t.expose('openedAt', { type: 'DateTime' }),
    orderId: t.exposeID('orderId', { nullable: true }),
    dashboardUrl: t.exposeString('dashboardUrl'),
  }),
});

const PaymentAppPayoutsType = builder.objectRef<PaymentAppPayouts>('PaymentAppPayouts').implement({
  description:
    'A connected payment app on the payouts page, read live from its provider. A null read is one the provider does not offer.',
  fields: (t) => ({
    appId: t.exposeID('appId'),
    appName: t.string({ resolve: ({ appId }) => findAppListing(appId)?.name ?? appId }),
    mode: t.expose('mode', { type: AppModeEnum }),
    dashboardUrl: t.exposeString('dashboardUrl'),
    available: t.field({
      type: [ProviderAmountType],
      nullable: true,
      resolve: (app) => (app.balance ? [...app.balance.available] : null),
    }),
    pending: t.field({
      type: [ProviderAmountType],
      nullable: true,
      resolve: (app) => (app.balance ? [...app.balance.pending] : null),
    }),
    payouts: t.field({
      type: [ProviderPayoutType],
      nullable: true,
      resolve: (app) => (app.payouts ? [...app.payouts] : null),
    }),
    disputes: t.field({
      type: [ProviderDisputeType],
      nullable: true,
      resolve: (app) => (app.disputes ? [...app.disputes] : null),
    }),
    unavailable: t.exposeBoolean('unavailable'),
  }),
});

/**
 * The payments' dependencies of one request.
 *
 * @param context - The request context.
 * @returns The database, cipher, connectors and webhook origin.
 */
function readPaymentDependencies(context: GraphqlContext): PaymentDependencies {
  return {
    database: context.database,
    cipher: context.cipher,
    apps: context.paymentApps.apps,
    webhookBaseUrl: context.paymentApps.webhookBaseUrl,
  };
}

/**
 * Adds the payouts page's live reads (payouts: view, P5-07). The connections themselves are
 * the apps module's (ADR-0032).
 *
 * @returns Nothing.
 * @see readStorePayoutsOverview - the reads.
 */
export function registerPaymentAppsGraphql(): void {
  builder.queryFields((t) => ({
    storePayouts: t.field({
      type: [PaymentAppPayoutsType],
      description: 'Each connected payment app’s balance, payouts and disputes (screen 70).',
      authScopes: requireStoreArea('payouts', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStorePayoutsOverview(
          readPaymentDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
}

/**
 * Adds a card order's payment attempts to the admin's order.
 *
 * @param storeOrderType - The orders module's order type.
 * @returns Nothing.
 * @see listOrderPaymentAttempts - the read.
 */
export function registerPaymentsGraphql(
  storeOrderType: ReturnType<ReturnType<typeof builder.objectRef<StoreOrder>>['implement']>,
): void {
  builder.objectField(storeOrderType, 'paymentAttempts', (t) =>
    t.field({
      type: [OrderPaymentAttemptType],
      description: 'Its card payment attempts, oldest first (none unless paid by card).',
      resolve: (order, _args, context) =>
        order.paymentMethod === 'card'
          ? listOrderPaymentAttempts(
              context.database,
              requireViewer(context).viewer.userId,
              order.storeId,
              order.id,
            ).catch(rethrowAsGraphqlError)
          : [],
    }),
  );
}
