/**
 * Returns (P4-07b; screens 59–60): the merchant records a return of shipped units with its
 * reason, approves or declines it, receives it (its units back to a location's stock, or not
 * when damaged), then closes it. Each step locks the order, so two returns at once never take
 * back more than shipped.
 * @module orders
 */
import {
  runInTenantContext,
  type DatabaseClient,
  type TenantContext,
  type TenantTransaction,
} from '@zkzok/db';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordOutboxEvent } from '../events/index.ts';
import { applyOnHandChange, listStockLocationIds } from '../inventory/index.ts';
import {
  collectStoreOrder,
  requireOrdersAccess,
  type OrderMember,
  type StoreOrder,
} from './admin.ts';
import { OrderError } from './errors.ts';
import { MAX_RETURN_REASON_LENGTH, type OrderEventKind, type ReturnStatus } from './rules.ts';
import { orderReturnLines, orderReturns, orders, storeOrderCounters } from './schema.ts';
import { recordOrderEvent, type OrderActor } from './timeline.ts';

/** Units of order lines, as the admin sends them for a return or a refund. */
export const ORDER_PART_LINES = z
  .array(z.object({ orderLineId: z.uuid(), quantity: z.number().int().min(1).max(10_000) }))
  .max(100);

const RETURN_INPUT = z.object({
  lines: ORDER_PART_LINES.min(1),
  reason: z.string().trim().min(1).max(MAX_RETURN_REASON_LENGTH),
});

export type OrderReturnInput = z.input<typeof RETURN_INPUT>;

/**
 * Adds up the units asked per line, a line named twice counting once with both.
 *
 * @param lines - The units asked.
 * @returns The units per line.
 */
export function collectRequestedUnits(
  lines: readonly { readonly orderLineId: string; readonly quantity: number }[],
): Map<string, number> {
  const requested = new Map<string, number>();
  for (const line of lines) {
    requested.set(line.orderLineId, (requested.get(line.orderLineId) ?? 0) + line.quantity);
  }
  return requested;
}

/**
 * Runs a change of one of the store's orders under its lock: the order read whole first, the
 * change given it, and the order read again after.
 *
 * @param client - The database client.
 * @param context - The store's tenant context (a member's, or the store's alone for a shopper).
 * @param orderId - The order.
 * @param change - The change, given the transaction and the order as it stands.
 * @returns The order after the change.
 * @throws OrderError `NOT_FOUND`, and what the change throws.
 */
export async function runLockedOrderChange(
  client: DatabaseClient,
  context: TenantContext,
  orderId: string,
  change: (tx: TenantTransaction, order: StoreOrder) => Promise<void>,
): Promise<StoreOrder> {
  if (!z.uuid().safeParse(orderId).success) throw new OrderError('NOT_FOUND');
  return runInTenantContext(client, context, async (tx) => {
    const [locked] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.id, orderId))
      .for('update');
    if (!locked) throw new OrderError('NOT_FOUND');
    await change(tx, await collectStoreOrder(tx, orderId));
    return collectStoreOrder(tx, orderId);
  });
}

/**
 * Records a return of a confirmed order's shipped units, each line up to what shipped less
 * what other returns (not declined) take back; `order.returnCreated` follows.
 *
 * @param client - The database client.
 * @param member - Who records it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The units per line, and the reason.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`; `VALIDATION` naming the field (`lines` for more
 *   than may come back); `INVALID_STATE` (not confirmed, or nothing shipped).
 */
export async function createOrderReturn(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  input: OrderReturnInput,
): Promise<StoreOrder> {
  const parsed = RETURN_INPUT.safeParse(input);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'input'));
  }
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  return runLockedOrderChange(client, context, orderId, (tx, order) =>
    applyOrderReturn(tx, storeId, order, {
      lines: parsed.data.lines,
      reason: parsed.data.reason,
      customerNote: null,
      actor: { type: 'member', ...member },
    }),
  );
}

/**
 * Writes a return of an order locked as it stands (the merchant's, or the shopper's request
 * from their account): only shipped units not already in a return, the next return number,
 * the timeline event and `order.returnCreated`.
 *
 * @param tx - The store's transaction, the order locked.
 * @param storeId - The store.
 * @param order - The order as it stands.
 * @param input - The units per line, the reason, the shopper's note, and who asked.
 * @param input.lines - The units per line.
 * @param input.reason - The reason.
 * @param input.customerNote - The shopper's note, if any.
 * @param input.actor - Who records it.
 * @returns Resolves once written.
 * @throws OrderError `INVALID_STATE` (not confirmed, or nothing shipped); `VALIDATION`
 *   (`lines`) for more than may come back.
 */
export async function applyOrderReturn(
  tx: TenantTransaction,
  storeId: string,
  order: StoreOrder,
  input: {
    readonly lines: readonly { readonly orderLineId: string; readonly quantity: number }[];
    readonly reason: string;
    readonly customerNote: string | null;
    readonly actor: OrderActor;
  },
): Promise<void> {
  if (order.status !== 'confirmed' || order.fulfillmentStatus === 'unfulfilled') {
    throw new OrderError('INVALID_STATE');
  }
  const requested = collectRequestedUnits(input.lines);
  for (const [lineId, units] of requested) {
    const line = order.lines.find((candidate) => candidate.id === lineId);
    if (!line || units > line.fulfilledQuantity - line.returnedQuantity) {
      throw new OrderError('VALIDATION', 'lines');
    }
  }
  const [counter] = await tx
    .update(storeOrderCounters)
    .set({ lastReturnNumber: sql`${storeOrderCounters.lastReturnNumber} + 1` })
    .where(eq(storeOrderCounters.storeId, storeId))
    .returning({ number: storeOrderCounters.lastReturnNumber });
  if (!counter) throw new Error('No return number was taken.');
  const [created] = await tx
    .insert(orderReturns)
    .values({
      orderId: order.id,
      storeId,
      number: counter.number,
      reason: input.reason,
      customerNote: input.customerNote,
    })
    .returning({ id: orderReturns.id });
  if (!created) throw new Error('The return was not saved.');
  await tx.insert(orderReturnLines).values(
    [...requested].map(([orderLineId, quantity]) => ({
      returnId: created.id,
      orderLineId,
      storeId,
      quantity,
    })),
  );
  await recordOrderEvent(tx, {
    orderId: order.id,
    storeId,
    kind: 'returnCreated',
    actor: input.actor,
    note: input.reason,
  });
  await recordOutboxEvent(tx, storeId, {
    kind: 'order.returnCreated',
    payload: { orderId: order.id, number: order.number, returnId: created.id },
  });
}

/** A step of a return: the status it leaves, the one it reaches, and the event it records. */
interface ReturnStep {
  readonly from: ReturnStatus;
  readonly to: ReturnStatus;
  readonly kind: OrderEventKind;
  readonly at?: 'receivedAt' | 'closedAt';
}

/**
 * Moves a return one step, only from the status the step leaves.
 *
 * @param client - The database client.
 * @param member - Who moves it (needs orders: edit).
 * @param target - The store, the order and the return.
 * @param step - The step.
 * @param after - More of the same change, given the order and its account (the restock).
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not at the step's start).
 */
async function moveOrderReturn(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly returnId: string },
  step: ReturnStep,
  after?: (
    tx: TenantTransaction,
    order: StoreOrder,
    accountId: string,
  ) => Promise<Partial<typeof orderReturns.$inferInsert>>,
): Promise<StoreOrder> {
  const { storeId, orderId, returnId } = target;
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  if (!z.uuid().safeParse(returnId).success) throw new OrderError('NOT_FOUND');
  return runLockedOrderChange(client, context, orderId, async (tx, order) => {
    const found = order.returns.find((candidate) => candidate.id === returnId);
    if (!found) throw new OrderError('NOT_FOUND');
    if (found.status !== step.from) throw new OrderError('INVALID_STATE');
    const extra = after ? await after(tx, order, context.accountId) : {};
    await tx
      .update(orderReturns)
      .set({ status: step.to, ...(step.at ? { [step.at]: new Date() } : {}), ...extra })
      .where(and(eq(orderReturns.id, returnId), eq(orderReturns.status, step.from)));
    await recordOrderEvent(tx, {
      orderId,
      storeId,
      kind: step.kind,
      actor: { type: 'member', ...member },
    });
  });
}

/**
 * Approves a requested return.
 *
 * @param client - The database client.
 * @param member - Who approves it (needs orders: edit).
 * @param target - The store, the order and the return.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not requested).
 * @see rejectOrderReturn - the other answer.
 */
export async function approveOrderReturn(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly returnId: string },
): Promise<StoreOrder> {
  return moveOrderReturn(client, member, target, {
    from: 'requested',
    to: 'approved',
    kind: 'returnApproved',
  });
}

/**
 * Declines a requested return: its units may be asked back again.
 *
 * @param client - The database client.
 * @param member - Who declines it (needs orders: edit).
 * @param target - The store, the order and the return.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not requested).
 * @see approveOrderReturn - the other answer.
 */
export async function rejectOrderReturn(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly returnId: string },
): Promise<StoreOrder> {
  return moveOrderReturn(client, member, target, {
    from: 'requested',
    to: 'declined',
    kind: 'returnDeclined',
    at: 'closedAt',
  });
}

/**
 * Receives an approved return. With a location, its counted units go back to that location's
 * stock (a `returned` movement); without one they do not (damaged).
 *
 * @param client - The database client.
 * @param member - Who receives it (needs orders: edit).
 * @param target - The store, the order and the return.
 * @param restockLocationId - Where its units go back to, or `null`.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not approved); `VALIDATION`
 *   `locationId` (not one of the store's).
 */
export async function markOrderReturnReceived(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly returnId: string },
  restockLocationId: string | null,
): Promise<StoreOrder> {
  const { storeId, returnId } = target;
  if (restockLocationId !== null && !z.uuid().safeParse(restockLocationId).success) {
    throw new OrderError('VALIDATION', 'locationId');
  }
  return moveOrderReturn(
    client,
    member,
    target,
    { from: 'approved', to: 'received', kind: 'returnReceived', at: 'receivedAt' },
    async (tx, order, accountId) => {
      if (restockLocationId === null) return {};
      if (!(await listStockLocationIds(tx, storeId, [restockLocationId])).has(restockLocationId)) {
        throw new OrderError('VALIDATION', 'locationId');
      }
      const back = order.returns.find((candidate) => candidate.id === returnId)?.lines ?? [];
      for (const item of back) {
        const line = order.lines.find((candidate) => candidate.id === item.orderLineId);
        if (!line?.countsStock) continue;
        await applyOnHandChange(
          tx,
          { accountId, locationId: restockLocationId, storeId, variantId: line.variantId },
          {
            delta: item.quantity,
            reason: 'returned',
            note: `#${String(order.number)}`,
            actorUserId: member.userId,
          },
          line.variantId,
        );
      }
      return { restockLocationId };
    },
  );
}

/**
 * Closes a received return.
 *
 * @param client - The database client.
 * @param member - Who closes it (needs orders: edit).
 * @param target - The store, the order and the return.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not received).
 */
export async function closeOrderReturn(
  client: DatabaseClient,
  member: OrderMember,
  target: { readonly storeId: string; readonly orderId: string; readonly returnId: string },
): Promise<StoreOrder> {
  return moveOrderReturn(client, member, target, {
    from: 'received',
    to: 'closed',
    kind: 'returnClosed',
    at: 'closedAt',
  });
}
