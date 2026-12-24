/**
 * The store's started checkouts in the admin's GraphQL schema (P4-10b; screen 63): the list
 * and the figures with "orders: view", a reminder sent by hand with "orders: edit", the
 * recovery settings read with "orders: view" and saved with "settings: edit". Sending and
 * saving are recorded in the activity log.
 * @module cart
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import {
  listStoreCartCheckouts,
  readStoreCartRecovery,
  saveStoreCartRecovery,
  sendCartReminderByHand,
  sumStoreCartRecovery,
  type CartRecoveryPeriod,
  type CartRecoverySummary,
  type StoreCartCheckout,
  type StoreCartCheckoutPage,
  type StoreCartRecoverySettings,
} from './recovery.ts';

const CartCheckoutRecoveryEnum = builder.enumType('CartCheckoutRecovery', {
  values: ['notSent', 'sent', 'opened', 'recovered'] as const,
});
const CartReminderChannelEnum = builder.enumType('CartReminderChannel', {
  values: ['email', 'whatsapp'] as const,
});

const StoreCartCheckoutType = builder.objectRef<StoreCartCheckout>('StoreCartCheckout').implement({
  description: 'A checkout a shopper started with a contact and left (screen 63).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeInt('number'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    firstName: t.exposeString('firstName'),
    lastName: t.exposeString('lastName'),
    email: t.exposeString('email', { nullable: true }),
    phone: t.exposeString('phone', { nullable: true }),
    channel: t.field({ type: CartReminderChannelEnum, resolve: (row) => row.channel }),
    subtotal: t.field({ type: 'MinorAmount', resolve: (row) => row.subtotal.amountMinor }),
    currency: t.string({ resolve: (row) => row.subtotal.currency }),
    itemCount: t.exposeInt('itemCount'),
    recovery: t.field({ type: CartCheckoutRecoveryEnum, resolve: (row) => row.recovery }),
    reminderSentAt: t.expose('reminderSentAt', { type: 'DateTime', nullable: true }),
    orderId: t.exposeID('orderId', { nullable: true }),
    orderNumber: t.exposeInt('orderNumber', { nullable: true }),
    canSend: t.exposeBoolean('canSend'),
  }),
});

const StoreCartCheckoutPageType = builder
  .objectRef<StoreCartCheckoutPage>('StoreCartCheckoutPage')
  .implement({
    description: 'A page of the store’s started checkouts, newest first.',
    fields: (t) => ({
      items: t.field({ type: [StoreCartCheckoutType], resolve: (page) => [...page.items] }),
      page: t.exposeInt('page'),
      pageCount: t.exposeInt('pageCount'),
    }),
  });

const CartRecoveryPeriodType = builder
  .objectRef<CartRecoveryPeriod>('CartRecoveryPeriod')
  .implement({
    description: 'A period’s started checkouts: left, recovered, and the recovered sales.',
    fields: (t) => ({
      abandoned: t.exposeInt('abandoned'),
      recovered: t.exposeInt('recovered'),
      recoveredSales: t.expose('recoveredSales', { type: 'MinorAmount' }),
    }),
  });

const CartRecoverySummaryType = builder
  .objectRef<CartRecoverySummary>('CartRecoverySummary')
  .implement({
    description: 'The last 30 days of cart recovery and the 30 before (screen 63’s cards).',
    fields: (t) => ({
      current: t.field({ type: CartRecoveryPeriodType, resolve: (summary) => summary.current }),
      previous: t.field({ type: CartRecoveryPeriodType, resolve: (summary) => summary.previous }),
      currency: t.exposeString('currency'),
      bestChannel: t.field({
        type: CartReminderChannelEnum,
        nullable: true,
        resolve: (summary) => summary.bestChannel,
      }),
      bestChannelRecovered: t.exposeInt('bestChannelRecovered'),
    }),
  });

const StoreCartRecoveryType = builder
  .objectRef<StoreCartRecoverySettings>('StoreCartRecovery')
  .implement({
    description: 'The store’s cart reminder: on or off, and the hours it waits (1, 6 or 24).',
    fields: (t) => ({
      enabled: t.exposeBoolean('enabled'),
      delayHours: t.exposeInt('delayHours'),
    }),
  });

/**
 * Adds the started checkouts' queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerCartGraphql(): void {
  const readScope = requireStoreArea('orders', 'view');
  builder.queryFields((t) => ({
    storeCartCheckouts: t.field({
      type: StoreCartCheckoutPageType,
      description: 'A page of the store’s started checkouts (screen 63).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), page: t.arg.int() },
      resolve: (_root, { storeId, page }, context) =>
        listStoreCartCheckouts(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          page ?? 1,
        ).catch(rethrowAsGraphqlError),
    }),
    storeCartRecoverySummary: t.field({
      type: CartRecoverySummaryType,
      description: 'The store’s cart recovery over the last 30 days and the 30 before.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        sumStoreCartRecovery(context.database, requireViewer(context).viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        ),
    }),
    storeCartRecovery: t.field({
      type: StoreCartRecoveryType,
      description: 'The store’s cart reminder settings.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStoreCartRecovery(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    sendCartReminder: t.field({
      type: StoreCartCheckoutType,
      description: 'Sends a started checkout’s reminder now, once.',
      authScopes: requireStoreArea('orders', 'edit'),
      args: { storeId: t.arg.id({ required: true }), checkoutId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, checkoutId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => sendCartReminderByHand(database, userId, storeId, checkoutId),
          (checkout) => ({
            action: 'order.cartReminderSent',
            details: { number: checkout.number },
          }),
        ),
    }),
    saveStoreCartRecovery: t.field({
      type: StoreCartRecoveryType,
      description: 'Turns the store’s cart reminder on or off and sets its delay.',
      authScopes: requireStoreArea('settings', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        enabled: t.arg.boolean({ required: true }),
        delayHours: t.arg.int({ required: true }),
      },
      resolve: (_root, { storeId, enabled, delayHours }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveStoreCartRecovery(database, userId, storeId, { enabled, delayHours }),
          (settings) => ({
            action: 'store.cartRecoveryChanged',
            details: { enabled: settings.enabled, delayHours: settings.delayHours },
          }),
        ),
    }),
  }));
}
