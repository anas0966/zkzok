/**
 * Refunds (P4-07b; screen 58): money paid back outside the platform, by bank transfer or in
 * cash, and recorded on the order: units of its lines at the price paid with their tax share,
 * the shipping once, or an amount the merchant types (less, a deduction for instance). Never
 * more than was paid less what other refunds (done or awaiting) pay back.
 *
 * A member whose role carries a refund limit records the refund awaiting approval; the owner
 * or a member without a limit approves or declines it (the owner's decision, 2026-12-23; the
 * limit's amount in USD is compared once exchange rates exist).
 * @module orders
 */
import { applyCustomerOrderTotals } from '../customers/index.ts';
import type { DatabaseClient, TenantTransaction } from '@zkzok/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordOutboxEvent } from '../events/index.ts';
import type { StoreAreaScope } from '../permissions/index.ts';
import {
  collectStoreOrder,
  resolveOrderAreaScope,
  type OrderMember,
  type StoreOrder,
} from './admin.ts';
import { sumOrderLineUnits } from './amounts.ts';
import { OrderError } from './errors.ts';
import { ORDER_PART_LINES, collectRequestedUnits, runLockedOrderChange } from './returns.ts';
import {
  MAX_RETURN_REASON_LENGTH,
  REFUND_METHODS,
  calculateRefundAmount,
  describeRefundedPaymentStatus,
} from './rules.ts';
import { orderRefundLines, orderRefunds, orders } from './schema.ts';
import { recordOrderEvent, type OrderActor } from './timeline.ts';

const REFUND_INPUT = z.object({
  lines: ORDER_PART_LINES.default([]),
  includeShipping: z.boolean().default(false),
  /** Typed by the merchant, in minor units; figured from the lines when left out. */
  amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  method: z.enum(REFUND_METHODS),
  reason: z.string().trim().min(1).max(MAX_RETURN_REASON_LENGTH),
  returnId: z.uuid().optional(),
});

export type OrderRefundInput = z.input<typeof REFUND_INPUT>;

/**
 * Tells whether the person's refunds wait for approval: a role with a refund limit, unless
 * they own the account.
 *
 * @param scope - Their access to the store's refunds.
 * @returns Whether they do.
 */
function isRefundApprovalNeeded(scope: StoreAreaScope): boolean {
  return !scope.access.isOwner && scope.access.limits.refundApprovalThresholdUsd !== null;
}

/**
 * Completes a refund on the order: what it paid back is added up, the payment status follows,
 * and `order.refunded` is recorded.
 *
 * @param tx - The order's transaction.
 * @param order - The order as it stood.
 * @param refund - The refund: its id, store, amount and reason.
 * @param actor - Who completed it: the member, or the payment app's settlement.
 * @returns Resolves once recorded.
 */
async function applyRefundCompletion(
  tx: TenantTransaction,
  order: StoreOrder,
  refund: {
    readonly id: string;
    readonly storeId: string;
    readonly amount: number;
    readonly reason: string;
  },
  actor: OrderActor,
): Promise<void> {
  const refunded = order.refunded + refund.amount;
  await tx
    .update(orders)
    .set({
      refunded: sql`${orders.refunded} + ${refund.amount}`,
      paymentStatus: describeRefundedPaymentStatus(order.totals.total, refunded),
    })
    .where(eq(orders.id, order.id));
  if (order.customerId) {
    await applyCustomerOrderTotals(tx, order.customerId, { orders: 0, spent: -refund.amount });
  }
  await recordOrderEvent(tx, {
    orderId: order.id,
    storeId: refund.storeId,
    kind: 'refunded',
    actor,
    note: refund.reason,
  });
  await recordOutboxEvent(tx, refund.storeId, {
    kind: 'order.refunded',
    payload: {
      orderId: order.id,
      number: order.number,
      refundId: refund.id,
      amount: refund.amount,
    },
  });
}

/**
 * Records a refund of a paid order: from its lines' units (each up to what is left to pay
 * back), its shipping once, or an amount typed; completed at once, or awaiting approval for a
 * member with a refund limit (`refundRequested`).
 *
 * @param client - The database client.
 * @param member - Who records it (needs refunds: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The lines, the shipping, the amount, the method, the reason and the return.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`; `INVALID_STATE` (not paid); `VALIDATION` naming
 *   the field: `lines` (more than is left), `includeShipping` (paid back already), `returnId`
 *   (not the order's, or declined), `amount` (nothing to pay back, or more than is left).
 */
export async function createOrderRefund(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  input: OrderRefundInput,
): Promise<StoreOrder> {
  const parsed = REFUND_INPUT.safeParse(input);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'input'));
  }
  const ask = parsed.data;
  const scope = await resolveOrderAreaScope(client, member.userId, storeId, 'refunds', 'edit');
  const awaiting = isRefundApprovalNeeded(scope);
  return runLockedOrderChange(client, scope.context, orderId, async (tx, order) => {
    if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') {
      throw new OrderError('INVALID_STATE');
    }
    if (ask.method === 'original_payment' && order.paymentMethod !== 'card') {
      throw new OrderError('VALIDATION', 'method');
    }
    const open = order.refunds.filter(
      (refund) => refund.status !== 'declined' && refund.status !== 'failed',
    );
    if (ask.returnId !== undefined) {
      const linked = order.returns.find((candidate) => candidate.id === ask.returnId);
      if (!linked || linked.status === 'declined') throw new OrderError('VALIDATION', 'returnId');
    }
    const requested = collectRequestedUnits(ask.lines);
    const priced: { quantity: number; ofQuantity: number; lineTotal: number }[] = [];
    for (const [lineId, units] of requested) {
      const line = order.lines.find((candidate) => candidate.id === lineId);
      if (!line || units > line.quantity - sumOrderLineUnits(open, lineId)) {
        throw new OrderError('VALIDATION', 'lines');
      }
      priced.push({ quantity: units, ofQuantity: line.quantity, lineTotal: line.lineTotal });
    }
    if (ask.includeShipping && open.some((refund) => refund.shippingAmount > 0)) {
      throw new OrderError('VALIDATION', 'includeShipping');
    }
    const figured = calculateRefundAmount(
      order.totals,
      priced,
      ask.includeShipping ? order.totals.shipping : 0,
    );
    const amount = ask.amount ?? figured.amount;
    const left = order.totals.total - open.reduce((sum, refund) => sum + refund.amount, 0);
    if (amount <= 0 || amount > left) throw new OrderError('VALIDATION', 'amount');
    const [created] = await tx
      .insert(orderRefunds)
      .values({
        orderId,
        storeId,
        returnId: ask.returnId ?? null,
        status: awaiting
          ? 'pending_approval'
          : ask.method === 'original_payment'
            ? 'processing'
            : 'completed',
        method: ask.method,
        amount,
        shippingAmount: Math.min(figured.shipping, amount),
        reason: ask.reason,
        requestedBy: member.userId,
        decidedBy: awaiting ? null : member.userId,
        decidedAt: awaiting ? null : new Date(),
      })
      .returning({ id: orderRefunds.id });
    if (!created) throw new Error('The refund was not saved.');
    if (requested.size > 0) {
      await tx.insert(orderRefundLines).values(
        [...requested].map(([orderLineId, quantity]) => ({
          refundId: created.id,
          orderLineId,
          storeId,
          quantity,
        })),
      );
    }
    if (awaiting) {
      await recordOrderEvent(tx, {
        orderId,
        storeId,
        kind: 'refundRequested',
        actor: { type: 'member', ...member },
        note: ask.reason,
      });
      return;
    }
    if (ask.method === 'original_payment') {
      await submitRefundToPaymentApp(tx, order, { id: created.id, storeId, amount });
      return;
    }
    await applyRefundCompletion(
      tx,
      order,
      { id: created.id, storeId, amount, reason: ask.reason },
      { type: 'member', ...member },
    );
  });
}

/**
 * Sends a refund to the payment app that took the order's card payment: the payments
 * module's consumer asks the provider (`order.refundSubmitted`), and the provider's answer
 * settles it (`applyOrderRefundResult`).
 *
 * @param tx - The store's transaction.
 * @param order - The order.
 * @param refund - The refund: its id, store and amount.
 * @returns Resolves once recorded.
 */
async function submitRefundToPaymentApp(
  tx: TenantTransaction,
  order: StoreOrder,
  refund: { readonly id: string; readonly storeId: string; readonly amount: number },
): Promise<void> {
  await recordOutboxEvent(tx, refund.storeId, {
    kind: 'order.refundSubmitted',
    payload: { orderId: order.id, refundId: refund.id, amount: refund.amount },
  });
}

/**
 * Settles a refund sent to the payment app, from the provider's answer: completed (the order's
 * refunded amount and payment status change then), or failed (its units and amount may be
 * paid back again another way).
 *
 * @param tx - The store's transaction (the payments module's).
 * @param storeId - The store.
 * @param refundId - The refund.
 * @param succeeded - Whether the provider paid it back.
 * @returns Whether it was settled now (`false` when it was not processing: settled already).
 * @see createOrderRefund - where it starts.
 */
export async function applyOrderRefundResult(
  tx: TenantTransaction,
  storeId: string,
  refundId: string,
  succeeded: boolean,
): Promise<boolean> {
  const [settled] = await tx
    .update(orderRefunds)
    .set({ status: succeeded ? 'completed' : 'failed', decidedAt: new Date() })
    .where(and(eq(orderRefunds.id, refundId), eq(orderRefunds.status, 'processing')))
    .returning();
  if (!settled) return false;
  await tx
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.id, settled.orderId))
    .for('update');
  const order = await collectStoreOrder(tx, settled.orderId);
  if (succeeded) {
    await applyRefundCompletion(
      tx,
      order,
      { id: settled.id, storeId, amount: settled.amount, reason: settled.reason },
      { type: 'system' },
    );
  } else {
    await recordOrderEvent(tx, {
      orderId: settled.orderId,
      storeId,
      kind: 'refundFailed',
      actor: { type: 'system' },
      note: settled.reason,
    });
  }
  return true;
}

/**
 * Answers a refund awaiting approval: approved, it completes; declined, its units and amount
 * may be paid back again. Only the owner or a member without a refund limit answers.
 *
 * @param client - The database client.
 * @param member - Who answers (needs refunds: edit, without a limit).
 * @param target - The store, the order and the refund.
 * @param approve - Whether it is approved.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN` (a limit), `INVALID_STATE` (not awaiting).
 */
export async function resolveOrderRefund(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly refundId: string },
  approve: boolean,
): Promise<StoreOrder> {
  const { storeId, orderId, refundId } = target;
  const scope = await resolveOrderAreaScope(client, member.userId, storeId, 'refunds', 'edit');
  if (isRefundApprovalNeeded(scope)) throw new OrderError('FORBIDDEN');
  if (!z.uuid().safeParse(refundId).success) throw new OrderError('NOT_FOUND');
  return runLockedOrderChange(client, scope.context, orderId, async (tx, order) => {
    const refund = order.refunds.find((candidate) => candidate.id === refundId);
    if (!refund) throw new OrderError('NOT_FOUND');
    if (refund.status !== 'pending_approval') throw new OrderError('INVALID_STATE');
    if (approve && order.paymentStatus !== 'paid' && order.paymentStatus !== 'partially_refunded') {
      throw new OrderError('INVALID_STATE');
    }
    const toApp = approve && refund.method === 'original_payment';
    await tx
      .update(orderRefunds)
      .set({
        status: toApp ? 'processing' : approve ? 'completed' : 'declined',
        decidedBy: member.userId,
        decidedAt: new Date(),
      })
      .where(and(eq(orderRefunds.id, refundId), eq(orderRefunds.status, 'pending_approval')));
    if (toApp) {
      await submitRefundToPaymentApp(tx, order, { id: refund.id, storeId, amount: refund.amount });
      return;
    }
    if (approve) {
      await applyRefundCompletion(
        tx,
        order,
        { id: refund.id, storeId, amount: refund.amount, reason: refund.reason },
        { type: 'member', ...member },
      );
      return;
    }
    await recordOrderEvent(tx, {
      orderId,
      storeId,
      kind: 'refundDeclined',
      actor: { type: 'member', ...member },
    });
  });
}
