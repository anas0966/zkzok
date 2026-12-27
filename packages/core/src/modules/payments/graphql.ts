/**
 * Card payments in the admin's GraphQL schema (P5-05): a card order's payment attempts on its
 * page. Its order is read with orders: view; the read checks it again.
 * @module payments
 */
import { builder, requireViewer, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import { findAppListing } from '../apps/index.ts';
import type { StoreOrder } from '../orders/index.ts';
import { PAYMENT_ATTEMPT_STATUSES } from './catalog.ts';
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
