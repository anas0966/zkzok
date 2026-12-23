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
  type GraphqlContext,
} from '../../graphql/builder.ts';
import type { DatabaseClient } from '@zkzok/db';
import type { AuditAction } from '../audit/index.ts';
import { runStoreAudited, type StoreAuditEntry } from '../stores/index.ts';
import type { OrderMember, StoreOrder, StoreOrderRefund, StoreOrderReturn } from './admin.ts';
import { createOrderRefund, resolveOrderRefund } from './refunds.ts';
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
 * Adds the returns' and refunds' fields to the order, and their mutations.
 *
 * @param storeOrderType - The order's GraphQL type.
 * @returns Nothing.
 */
export function registerOrderReturnsGraphql(
  storeOrderType: ReturnType<ReturnType<typeof builder.objectRef<StoreOrder>>['implement']>,
): void {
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
