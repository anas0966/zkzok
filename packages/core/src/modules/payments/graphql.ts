/**
 * Card payments in the admin's GraphQL schema (P5-05, P5-06): a card order's payment attempts
 * on its page (orders: view), and the store's connections to its payment apps, connected with
 * the merchant's keys (settings; the keys never come back).
 * @module payments
 */
import {
  PAYMENT_APP_MODES,
  type ProviderAmount,
  type ProviderDispute,
  type ProviderPayout,
} from '@zkzok/app-sdk/payments';
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import { findAppListing } from '../apps/index.ts';
import type { StoreOrder } from '../orders/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  PAYMENT_ATTEMPT_STATUSES,
  PAYMENT_CONNECTION_STATUSES,
  type PaymentDependencies,
} from './catalog.ts';
import { readStorePayoutsOverview, type PaymentAppPayouts } from './payouts.ts';
import {
  checkPaymentAppConnection,
  connectPaymentApp,
  disconnectPaymentApp,
  listPaymentAppConnections,
  readPaymentAppConnection,
  type PaymentAppConnectionView,
} from './connections.ts';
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

const PaymentAppModeEnum = builder.enumType('PaymentAppMode', { values: PAYMENT_APP_MODES });

const PaymentConnectionStatusEnum = builder.enumType('PaymentConnectionStatus', {
  values: PAYMENT_CONNECTION_STATUSES,
});

const PaymentAppEventType = builder
  .objectRef<{ readonly type: string; readonly receivedAt: Date }>('PaymentAppEvent')
  .implement({
    description: 'An event the provider sent the store.',
    fields: (t) => ({
      type: t.exposeString('type'),
      receivedAt: t.expose('receivedAt', { type: 'DateTime' }),
    }),
  });

const PaymentAppConnectionType = builder
  .objectRef<PaymentAppConnectionView>('PaymentAppConnection')
  .implement({
    description: 'A store’s connection to a payment app (25b); its keys never come back.',
    fields: (t) => ({
      appId: t.exposeID('appId'),
      mode: t.expose('mode', { type: PaymentAppModeEnum }),
      status: t.expose('status', { type: PaymentConnectionStatusEnum }),
      problem: t.exposeString('problem', {
        nullable: true,
        description: 'Why the last check failed: `invalid` or `modeMismatch`.',
      }),
      secretHint: t.exposeString('secretHint', {
        description: 'The secret key’s last 4 characters.',
      }),
      publicKey: t.exposeString('publicKey', { nullable: true }),
      webhookUrl: t.exposeString('webhookUrl'),
      lastEvent: t.field({
        type: PaymentAppEventType,
        nullable: true,
        resolve: (connection) => connection.lastEvent,
      }),
      checkedAt: t.expose('checkedAt', { type: 'DateTime' }),
      currencies: t.exposeStringList('currencies'),
      connectedAt: t.expose('connectedAt', { type: 'DateTime' }),
    }),
  });

/** What a payment app asks the merchant for, before it is connected. */
interface PaymentAppSetup {
  readonly fields: readonly { readonly name: string; readonly secret: boolean }[];
  readonly currencies: readonly string[];
}

const PaymentAppSetupType = builder.objectRef<PaymentAppSetup>('PaymentAppSetup').implement({
  description: 'A payment app’s key fields and the currencies it charges in (25b).',
  fields: (t) => ({
    fields: t.field({
      type: [
        builder
          .objectRef<PaymentAppSetup['fields'][number]>('PaymentAppCredentialField')
          .implement({
            fields: (f) => ({ name: f.exposeString('name'), secret: f.exposeBoolean('secret') }),
          }),
      ],
      resolve: (setup) => [...setup.fields],
    }),
    currencies: t.field({ type: ['String'], resolve: (setup) => [...setup.currencies] }),
  }),
});

const PaymentCredentialInput = builder.inputType('PaymentCredentialInput', {
  description: 'One key the app asks for, by its field name.',
  fields: (t) => ({
    name: t.string({ required: true }),
    value: t.string({ required: true }),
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
    mode: t.expose('mode', { type: PaymentAppModeEnum }),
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
 * Adds the store's payment app connections: their reads (settings: view) and connecting,
 * checking and disconnecting them (settings: edit, audited without keys); and the payouts
 * page's live reads (payouts: view, P5-07).
 *
 * @returns Nothing.
 * @see connectPaymentApp - connecting.
 */
export function registerPaymentAppsGraphql(): void {
  const writeScope = requireStoreArea('settings', 'edit');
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
    paymentAppConnections: t.field({
      type: [PaymentAppConnectionType],
      description: 'The store’s connected payment apps (40).',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        listPaymentAppConnections(
          readPaymentDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
    paymentAppSetup: t.field({
      type: PaymentAppSetupType,
      nullable: true,
      description: 'What a payment app asks for; null for an app that is not a payment app.',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { appId }, context) => {
        const connector = context.paymentApps.apps(appId);
        return connector
          ? { fields: connector.credentialFields, currencies: connector.currencies }
          : null;
      },
    }),
    paymentAppConnection: t.field({
      type: PaymentAppConnectionType,
      nullable: true,
      description: 'A payment app’s connection, or null before it is connected (25b).',
      authScopes: requireStoreArea('settings', 'view'),
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        readPaymentAppConnection(
          readPaymentDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
          appId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    connectPaymentApp: t.field({
      type: PaymentAppConnectionType,
      description: 'Checks the merchant’s keys with the provider, then connects the app.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        appId: t.arg.id({ required: true }),
        mode: t.arg({ type: PaymentAppModeEnum, required: true }),
        credentials: t.arg({ type: [PaymentCredentialInput], required: true }),
      },
      resolve: (_root, { storeId, appId, mode, credentials }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            connectPaymentApp(
              { ...readPaymentDependencies(context), database },
              userId,
              storeId,
              appId,
              {
                mode,
                credentials: Object.fromEntries(
                  credentials.slice(0, 10).map((credential) => [credential.name, credential.value]),
                ),
              },
            ),
          (connection) => ({
            action: 'store.paymentAppConnected',
            details: { app: findAppListing(connection.appId)?.name ?? connection.appId, mode },
          }),
        ),
    }),
    checkPaymentAppConnection: t.field({
      type: PaymentAppConnectionType,
      description: 'Checks a connected app’s keys with the provider again.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        checkPaymentAppConnection(
          readPaymentDependencies(context),
          requireViewer(context).viewer.userId,
          storeId,
          appId,
        ).catch(rethrowAsGraphqlError),
    }),
    disconnectPaymentApp: t.field({
      type: 'ID',
      description: 'Disconnects a payment app: its keys are deleted; answers its id.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), appId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, appId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            disconnectPaymentApp(
              { ...readPaymentDependencies(context), database },
              userId,
              storeId,
              appId,
            ),
          (disconnected) => ({
            action: 'store.paymentAppDisconnected',
            details: { app: findAppListing(disconnected)?.name ?? disconnected },
          }),
        ),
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
