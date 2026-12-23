/**
 * Returns and refunds in the admin's GraphQL schema (P4-07b; screens 58–60): the order's
 * returns and refunds, a return's steps with orders: edit, refunds with refunds: edit, each
 * recorded in the activity log by order number.
 * @module orders
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
  type GraphqlContext,
} from '../../graphql/builder.ts';
import type { DatabaseClient } from '@zkzok/db';
import type { AuditAction } from '../audit/index.ts';
import { runStoreAudited, type StoreAuditEntry } from '../stores/index.ts';
import type { OrderMember, StoreOrder, StoreOrderRefund, StoreOrderReturn } from './admin.ts';
import { listOrderFulfillmentLocations, type OrderFulfillmentLocation } from './fulfillment.ts';
import { createOrderRefund, resolveOrderRefund } from './refunds.ts';
import {
  findStoreReturn,
  listStoreReturns,
  type ReturnListItem,
  type ReturnListPage,
} from './returns-admin.ts';
import {
  approveOrderReturn,
  closeOrderReturn,
  createOrderReturn,
  rejectOrderReturn,
  markOrderReturnReceived,
} from './returns.ts';
import { REFUND_METHODS, REFUND_STATUSES, RETURN_STATUSES } from './rules.ts';

const ReturnStatusEnum = builder.enumType('ReturnStatus', { values: RETURN_STATUSES });
const RefundStatusEnum = builder.enumType('RefundStatus', { values: REFUND_STATUSES });
const RefundMethodEnum = builder.enumType('RefundMethod', { values: REFUND_METHODS });

export const OrderPartLineType = builder
  .objectRef<StoreOrderReturn['lines'][number]>('OrderPartLine')
  .implement({
    description: 'Units of an order line in a return or a refund.',
    fields: (t) => ({
      orderLineId: t.exposeID('orderLineId'),
      quantity: t.exposeInt('quantity'),
    }),
  });

export const OrderReturnType = builder.objectRef<StoreOrderReturn>('OrderReturn').implement({
  description: 'A return of shipped units (P4-07b).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeInt('number'),
    status: t.expose('status', { type: ReturnStatusEnum }),
    reason: t.exposeString('reason'),
    restockLocationId: t.exposeID('restockLocationId', { nullable: true }),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    receivedAt: t.expose('receivedAt', { type: 'DateTime', nullable: true }),
    closedAt: t.expose('closedAt', { type: 'DateTime', nullable: true }),
    lines: t.field({ type: [OrderPartLineType], resolve: (part) => [...part.lines] }),
  }),
});

export const OrderRefundType = builder.objectRef<StoreOrderRefund>('OrderRefund').implement({
  description: 'A refund recorded on an order, done or awaiting approval (P4-07b).',
  fields: (t) => ({
    id: t.exposeID('id'),
    returnId: t.exposeID('returnId', { nullable: true }),
    status: t.expose('status', { type: RefundStatusEnum }),
    method: t.expose('method', { type: RefundMethodEnum }),
    amount: t.expose('amount', { type: 'MinorAmount' }),
    shippingAmount: t.expose('shippingAmount', { type: 'MinorAmount' }),
    reason: t.exposeString('reason'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    decidedAt: t.expose('decidedAt', { type: 'DateTime', nullable: true }),
    lines: t.field({ type: [OrderPartLineType], resolve: (part) => [...part.lines] }),
  }),
});

const ReturnListLineType = builder
  .objectRef<ReturnListItem['items'][number]>('ReturnListLine')
  .implement({
    description: 'A product in a listed return.',
    fields: (t) => ({ title: t.exposeString('title'), quantity: t.exposeInt('quantity') }),
  });

const FulfillmentLocationLineType = builder
  .objectRef<OrderFulfillmentLocation['lines'][number]>('OrderFulfillmentLocationLine')
  .implement({
    description: 'A line’s units on hand at a location; null when its variant counts no stock.',
    fields: (t) => ({
      orderLineId: t.exposeID('orderLineId'),
      onHand: t.exposeInt('onHand', { nullable: true }),
    }),
  });

const ReturnListItemType = builder.objectRef<ReturnListItem>('ReturnListItem').implement({
  description: 'A return in the store’s list (screen 59).',
  fields: (t) => ({
    id: t.exposeID('id'),
    number: t.exposeInt('number'),
    status: t.expose('status', { type: ReturnStatusEnum }),
    reason: t.exposeString('reason'),
    createdAt: t.expose('createdAt', { type: 'DateTime' }),
    orderId: t.exposeID('orderId'),
    orderNumber: t.exposeInt('orderNumber'),
    customerName: t.exposeString('customerName'),
    items: t.field({
      type: [ReturnListLineType],
      resolve: (item) => [...item.items],
    }),
  }),
});

const ReturnStatusCountsType = builder
  .objectRef<ReturnListPage['counts']>('ReturnStatusCounts')
  .implement({
    description: 'How many returns each status holds.',
    fields: (t) => ({
      requested: t.exposeInt('requested'),
      approved: t.exposeInt('approved'),
      declined: t.exposeInt('declined'),
      received: t.exposeInt('received'),
      closed: t.exposeInt('closed'),
    }),
  });

const ReturnListPageType = builder.objectRef<ReturnListPage>('ReturnListPage').implement({
  description: 'A page of the store’s returns in one status, newest first.',
  fields: (t) => ({
    items: t.field({ type: [ReturnListItemType], resolve: (page) => [...page.items] }),
    counts: t.field({ type: ReturnStatusCountsType, resolve: (page) => page.counts }),
    page: t.exposeInt('page'),
    pageSize: t.exposeInt('pageSize'),
  }),
});

const FulfillmentLocationType = builder
  .objectRef<OrderFulfillmentLocation>('OrderFulfillmentLocation')
  .implement({
    description: 'A location an order can ship from, with each line’s units on hand there.',
    fields: (t) => ({
      locationId: t.exposeID('locationId'),
      name: t.exposeString('name'),
      lines: t.field({
        type: [FulfillmentLocationLineType],
        resolve: (place) => [...place.lines],
      }),
    }),
  });

const OrderPartLineInputType = builder.inputType('OrderPartLineInput', {
  fields: (t) => ({
    orderLineId: t.id({ required: true }),
    quantity: t.int({ required: true }),
  }),
});

const OrderReturnInputType = builder.inputType('OrderReturnInput', {
  fields: (t) => ({
    lines: t.field({ type: [OrderPartLineInputType], required: true }),
    reason: t.string({ required: true }),
  }),
});

const OrderRefundInputType = builder.inputType('OrderRefundInput', {
  fields: (t) => ({
    lines: t.field({ type: [OrderPartLineInputType] }),
    includeShipping: t.boolean(),
    amount: t.field({ type: 'MinorAmount' }),
    method: t.field({ type: RefundMethodEnum, required: true }),
    reason: t.string({ required: true }),
    returnId: t.id(),
  }),
});

/** A step of an order's return or refund, named by its part's id. */
interface OrderPartStep {
  readonly description: string;
  readonly area: 'orders' | 'refunds';
  readonly action: AuditAction;
  readonly run: (
    database: DatabaseClient,
    member: OrderMember,
    target: { storeId: string; orderId: string; partId: string },
  ) => Promise<StoreOrder>;
}

/** The steps that take a return or refund one status on. */
const ORDER_PART_STEPS: Record<string, OrderPartStep> = {
  approveOrderReturn: {
    description: 'Approves a requested return.',
    area: 'orders',
    action: 'order.returnApproved',
    run: (database, member, { partId, ...target }) =>
      approveOrderReturn(database, member, { ...target, returnId: partId }),
  },
  rejectOrderReturn: {
    description: 'Declines a requested return.',
    area: 'orders',
    action: 'order.returnDeclined',
    run: (database, member, { partId, ...target }) =>
      rejectOrderReturn(database, member, { ...target, returnId: partId }),
  },
  closeOrderReturn: {
    description: 'Closes a received return.',
    area: 'orders',
    action: 'order.returnClosed',
    run: (database, member, { partId, ...target }) =>
      closeOrderReturn(database, member, { ...target, returnId: partId }),
  },
  approveOrderRefund: {
    description: 'Approves a refund awaiting approval (a member without a refund limit).',
    area: 'refunds',
    action: 'order.refundApproved',
    run: (database, member, { partId, ...target }) =>
      resolveOrderRefund(database, member, { ...target, refundId: partId }, true),
  },
  rejectOrderRefund: {
    description: 'Declines a refund awaiting approval (a member without a refund limit).',
    area: 'refunds',
    action: 'order.refundDeclined',
    run: (database, member, { partId, ...target }) =>
      resolveOrderRefund(database, member, { ...target, refundId: partId }, false),
  },
};

/**
 * The activity log entry of an order's change, by its order number.
 *
 * @param action - The audit action.
 * @returns The entry, given the order.
 */
function buildOrderAudit(action: AuditAction): (order: StoreOrder) => StoreAuditEntry {
  return (order) => ({ action, details: { orderNumber: String(order.number) } });
}

/**
 * The member acting through GraphQL.
 *
 * @param context - The request's context.
 * @param userId - The member.
 * @returns The member with their name.
 */
function readOrderMember(context: GraphqlContext, userId: string): OrderMember {
  return { userId, name: requireViewer(context).viewer.name };
}

/**
 * Adds the returns' and refunds' queries and mutations, and where an order ships from.
 *
 * @param storeOrderType - The order's GraphQL type.
 * @returns Nothing.
 */
export function registerOrderReturnsGraphql(
  storeOrderType: ReturnType<ReturnType<typeof builder.objectRef<StoreOrder>>['implement']>,
): void {
  const readOrdersScope = requireStoreArea('orders', 'view');
  const StoreReturnType = builder
    .objectRef<{ returnId: string; order: StoreOrder }>('StoreReturn')
    .implement({
      description: 'A return with its whole order (screen 60).',
      fields: (t) => ({
        return: t.field({
          type: OrderReturnType,
          resolve: ({ returnId, order }) => {
            const found = order.returns.find((candidate) => candidate.id === returnId);
            if (!found) throw new Error('The return is not in its order.');
            return found;
          },
        }),
        order: t.field({ type: storeOrderType, resolve: ({ order }) => order }),
      }),
    });
  builder.queryFields((t) => ({
    storeReturns: t.field({
      type: ReturnListPageType,
      description: 'A page of the store’s returns in one status (screen 59).',
      authScopes: readOrdersScope,
      args: {
        storeId: t.arg.id({ required: true }),
        status: t.arg({ type: ReturnStatusEnum }),
        page: t.arg.int(),
      },
      resolve: (_root, { storeId, status, page }, context) =>
        listStoreReturns(context.database, requireViewer(context).viewer.userId, storeId, {
          ...(status ? { status } : {}),
          ...(page ? { page } : {}),
        }).catch(rethrowAsGraphqlError),
    }),
    storeReturn: t.field({
      type: StoreReturnType,
      description: 'A return with its order (screen 60).',
      authScopes: readOrdersScope,
      args: { storeId: t.arg.id({ required: true }), returnId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, returnId }, context) =>
        findStoreReturn(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          returnId,
        ).catch(rethrowAsGraphqlError),
    }),
    orderFulfillmentLocations: t.field({
      type: [FulfillmentLocationType],
      description: 'Where an order can ship from, with its lines’ units there (screen 57).',
      authScopes: readOrdersScope,
      args: { storeId: t.arg.id({ required: true }), orderId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, orderId }, context) =>
        listOrderFulfillmentLocations(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
          orderId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  const writeOrdersScope = requireStoreArea('orders', 'edit');
  const writeRefundsScope = requireStoreArea('refunds', 'edit');
  builder.mutationFields((t) => ({
    ...Object.fromEntries(
      Object.entries(ORDER_PART_STEPS).map(([name, step]) => [
        name,
        t.field({
          type: storeOrderType,
          description: step.description,
          authScopes: step.area === 'orders' ? writeOrdersScope : writeRefundsScope,
          args: {
            storeId: t.arg.id({ required: true }),
            orderId: t.arg.id({ required: true }),
            partId: t.arg.id({ required: true }),
          },
          resolve: (_root, { storeId, orderId, partId }, context) =>
            runStoreAudited(
              context,
              storeId,
              (database, userId) =>
                step.run(database, readOrderMember(context, userId), { storeId, orderId, partId }),
              buildOrderAudit(step.action),
            ),
        }),
      ]),
    ),
    createOrderReturn: t.field({
      type: storeOrderType,
      description: 'Records a return of shipped units with its reason.',
      authScopes: writeOrdersScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        input: t.arg({ type: OrderReturnInputType, required: true }),
      },
      resolve: (_root, { storeId, orderId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            createOrderReturn(database, readOrderMember(context, userId), storeId, orderId, {
              lines: input.lines.map((line) => ({ ...line })),
              reason: input.reason,
            }),
          buildOrderAudit('order.returnCreated'),
        ),
    }),
    markOrderReturnReceived: t.field({
      type: storeOrderType,
      description: 'Receives an approved return, its units back to a location’s stock or not.',
      authScopes: writeOrdersScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        partId: t.arg.id({ required: true }),
        locationId: t.arg.id(),
      },
      resolve: (_root, { storeId, orderId, partId, locationId }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            markOrderReturnReceived(
              database,
              readOrderMember(context, userId),
              { storeId, orderId, returnId: partId },
              locationId ?? null,
            ),
          buildOrderAudit('order.returnReceived'),
        ),
    }),
    createOrderRefund: t.field({
      type: storeOrderType,
      description: 'Records a refund; a member with a refund limit records it awaiting approval.',
      authScopes: writeRefundsScope,
      args: {
        storeId: t.arg.id({ required: true }),
        orderId: t.arg.id({ required: true }),
        input: t.arg({ type: OrderRefundInputType, required: true }),
      },
      resolve: (_root, { storeId, orderId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            createOrderRefund(database, readOrderMember(context, userId), storeId, orderId, {
              lines: (input.lines ?? []).map((line) => ({ ...line })),
              includeShipping: input.includeShipping ?? false,
              method: input.method,
              reason: input.reason,
              ...(input.amount == null ? {} : { amount: input.amount }),
              ...(input.returnId == null ? {} : { returnId: input.returnId }),
            }),
          (order) =>
            buildOrderAudit(
              order.refunds.at(-1)?.status === 'pending_approval'
                ? 'order.refundRequested'
                : 'order.refunded',
            )(order),
        ),
    }),
  }));
}
