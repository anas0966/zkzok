/**
 * The store's orders in the admin (P4-06; screens 14, 17, 215, 216): the list with its tabs,
 * search and filters; an order with its lines and timeline; and what a member with "orders:
 * edit" does to it: marks a transfer paid, confirms a cash-on-delivery order by hand, cancels
 * an order (its reserved units given back), and writes team notes. The worker cancels orders
 * whose time ran out. Each change is conditional on the order's status, so two changes at
 * once cannot both apply.
 * @module orders
 */
import { applyCustomerOrderTotals } from '../customers/index.ts';
import type { ShipmentTrackingStatus } from '@zkzok/app-sdk/shipping';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';
import { recordOutboxEvent } from '../events/index.ts';
import { releaseOrderStock } from '../inventory/index.ts';
import {
  resolveStoreAreaScope,
  type RequiredAccess,
  type StoreAreaScope,
} from '../permissions/index.ts';
import { CANCELLABLE_STATUSES } from './actions.ts';
import { OrderError } from './errors.ts';
import {
  MAX_CANCEL_REASON_LENGTH,
  MAX_ORDER_NOTE_LENGTH,
  PAYMENT_METHODS,
  describeOrderTotals,
  type FulfillmentStatus,
  type OrderEventKind,
  type RefundMethod,
  type RefundStatus,
  type ReturnStatus,
  type ShipmentStatus,
  type OrderStatus,
  type OrderTotals,
  type PaymentMethod,
  type PaymentStatus,
} from './rules.ts';
import { sumOrderLineUnits, type OrderPartLine } from './amounts.ts';
import {
  orderAllocations,
  orderConfirmationCodes,
  orderEvents,
  orderFulfillmentLines,
  orderFulfillments,
  orderLines,
  orderRefundLines,
  orderRefunds,
  orderReturnLines,
  orderReturns,
  orders,
  type OrderAddress,
  type OrderShippingRate,
} from './schema.ts';
import { recordOrderEvent, type OrderActor } from './timeline.ts';
import { startRepeatingPass } from '../../repeating-pass.ts';

/** The list's tabs (screen 14). */
export const ORDER_LIST_TABS = ['all', 'toConfirm', 'unpaid', 'unfulfilled', 'cancelled'] as const;
export type OrderListTab = (typeof ORDER_LIST_TABS)[number];

/** The most orders a page lists. */
const MAX_PAGE_SIZE = 100;

/** The list's query, as the admin sends it. */
const LIST_QUERY = z.object({
  tab: z.enum(ORDER_LIST_TABS).default('all'),
  search: z.string().trim().max(100).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  createdFrom: z.coerce.date().optional(),
  createdBefore: z.coerce.date().optional(),
  /** One customer's orders (screen 21, P4-08). */
  customerId: z.uuid().optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
});

export type OrderListQuery = z.input<typeof LIST_QUERY>;

/** An order in the list. */
export interface OrderListItem {
  readonly id: string;
  /** Its store (P4-11). */
  readonly storeId: string;
  readonly number: number;
  readonly createdAt: Date;
  readonly customerName: string;
  readonly phone: string;
  readonly currency: string;
  readonly total: number;
  readonly paymentMethod: PaymentMethod;
  readonly paymentStatus: PaymentStatus;
  readonly status: OrderStatus;
  readonly fulfillmentStatus: FulfillmentStatus;
  /** Units ordered across its lines (the phone's list, P6-04). */
  readonly itemCount: number;
}

/** A page of the list, with each tab's count. */
export interface OrderListPage {
  readonly items: readonly OrderListItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly pageCount: number;
  readonly counts: Readonly<Record<OrderListTab, number>>;
}

/** An event of the timeline, as the admin shows it. */
export interface StoreOrderEvent {
  readonly id: string;
  readonly kind: OrderEventKind;
  readonly actorType: 'shopper' | 'member' | 'system';
  readonly actorName: string | null;
  readonly note: string | null;
  readonly createdAt: Date;
}

/** An order as the admin shows it (screen 17). */
export interface StoreOrder {
  readonly id: string;
  /** Its store (the admin's contact limit is read per store, P4-11). */
  readonly storeId: string;
  readonly number: number;
  readonly status: OrderStatus;
  readonly paymentMethod: PaymentMethod;
  readonly paymentStatus: PaymentStatus;
  readonly currency: string;
  readonly totals: OrderTotals;
  readonly email: string | null;
  readonly phone: string;
  readonly shippingAddress: OrderAddress;
  readonly shippingRate: OrderShippingRate;
  readonly note: string | null;
  readonly marketingConsent: boolean;
  readonly locale: 'ar' | 'en';
  readonly lines: readonly {
    readonly id: string;
    readonly variantId: string;
    readonly productTitle: string;
    readonly variantTitle: string | null;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly lineTotal: number;
    /** Units shipped so far (P4-07). */
    readonly fulfilledQuantity: number;
    /** Units in returns not declined (P4-07b). */
    readonly returnedQuantity: number;
    /** Units paid back by completed refunds. */
    readonly refundedQuantity: number;
    /** Whether the variant counted stock when ordered. */
    readonly countsStock: boolean;
  }[];
  /** The customer of its phone (P4-08). */
  readonly customerId: string | null;
  readonly fulfillmentStatus: FulfillmentStatus;
  /** Its shipments, oldest first (P4-07). */
  readonly fulfillments: readonly StoreOrderFulfillment[];
  /** Its returns and refunds, oldest first (P4-07b). */
  readonly returns: readonly StoreOrderReturn[];
  readonly refunds: readonly StoreOrderRefund[];
  /** What completed refunds paid back. */
  readonly refunded: number;
  readonly events: readonly StoreOrderEvent[];
  readonly createdAt: Date;
  readonly confirmedAt: Date | null;
  readonly cancelledAt: Date | null;
}

/** A shipment of an order, as the admin shows it. */
export interface StoreOrderFulfillment {
  readonly id: string;
  readonly locationId: string;
  readonly carrier: string | null;
  readonly trackingNumber: string | null;
  readonly status: ShipmentStatus;
  readonly createdAt: Date;
  readonly deliveredAt: Date | null;
  readonly lines: readonly { readonly orderLineId: string; readonly quantity: number }[];
  /** A label bought from a shipping app (P5-08): the app, its links, cost and tracking. */
  readonly carrierAppId: string | null;
  readonly trackingUrl: string | null;
  readonly labelUrl: string | null;
  readonly labelCost: number | null;
  readonly trackingStatus: ShipmentTrackingStatus | null;
  readonly trackingUpdatedAt: Date | null;
  /** The cash the courier collects, and when and in which batch it was remitted. */
  readonly codAmount: number | null;
  readonly remittedAt: Date | null;
  readonly remittanceBatch: string | null;
}

/** A return of an order, as the admin shows it (P4-07b). */
export interface StoreOrderReturn {
  readonly id: string;
  /** The store's return number, shown R-1001. */
  readonly number: number;
  readonly status: ReturnStatus;
  readonly reason: string;
  readonly restockLocationId: string | null;
  readonly createdAt: Date;
  readonly receivedAt: Date | null;
  readonly closedAt: Date | null;
  readonly lines: readonly OrderPartLine[];
}

/** A refund of an order, as the admin shows it (P4-07b). */
export interface StoreOrderRefund {
  readonly id: string;
  readonly returnId: string | null;
  readonly status: RefundStatus;
  readonly method: RefundMethod;
  readonly amount: number;
  readonly shippingAmount: number;
  readonly reason: string;
  readonly requestedBy: string;
  readonly decidedBy: string | null;
  readonly createdAt: Date;
  readonly decidedAt: Date | null;
  readonly lines: readonly OrderPartLine[];
}

/** A member acting on an order. */
export interface OrderMember {
  readonly userId: string;
  readonly name: string;
}

type OrderRow = typeof orders.$inferSelect;

/**
 * Checks the person's access to an area of the store's orders: the orders themselves, or their
 * refunds (P4-07b), and returns it with the person's role limits.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param area - Orders, or refunds.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context and the person's access.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (an archived store).
 * @see resolveStoreAreaScope - the access check.
 */
export async function resolveOrderAreaScope(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  area: 'orders' | 'refunds',
  required: RequiredAccess,
): Promise<StoreAreaScope> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, area, required);
  if (typeof scope === 'string')
    throw new OrderError(scope === 'ARCHIVED' ? 'INVALID_STATE' : scope);
  return scope;
}

/**
 * Checks the person's access to the store's orders.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context (person, account, store).
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (an archived store).
 * @see resolveOrderAreaScope - the check, with the area.
 */
export async function requireOrdersAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<StoreAreaScope['context']> {
  return (await resolveOrderAreaScope(client, userId, storeId, 'orders', required)).context;
}

/**
 * The condition of a tab.
 *
 * @param tab - The tab.
 * @returns Its condition, or `undefined` for all orders.
 */
function buildTabCondition(tab: OrderListTab): SQL | undefined {
  switch (tab) {
    case 'all':
      return undefined;
    case 'toConfirm':
      return eq(orders.status, 'unconfirmed');
    case 'unpaid':
      return and(eq(orders.paymentStatus, 'pending'), ne(orders.status, 'cancelled'));
    case 'unfulfilled':
      return and(eq(orders.status, 'confirmed'), ne(orders.fulfillmentStatus, 'fulfilled'));
    case 'cancelled':
      return eq(orders.status, 'cancelled');
  }
}

/**
 * The condition of a search: an order number (with or without `#`), or part of the
 * customer's name, phone or email.
 *
 * @param search - The typed search.
 * @returns Its condition, or `undefined` without one.
 */
function buildSearchCondition(search: string | undefined): SQL | undefined {
  const text = search?.replace(/^#/u, '').trim() ?? '';
  if (text === '') return undefined;
  const pattern = `%${text.replace(/[\\%_]/gu, (character) => `\\${character}`)}%`;
  const digits = text.replace(/\D/gu, '');
  return or(
    ...(/^\d{1,9}$/u.test(text) ? [eq(orders.number, Number(text))] : []),
    ilike(
      sql`(${orders.shippingAddress}->>'firstName') || ' ' || (${orders.shippingAddress}->>'lastName')`,
      pattern,
    ),
    ilike(orders.email, pattern),
    ...(digits.length >= 4 ? [ilike(orders.phone, `%${digits}%`)] : []),
  );
}

/** Unpaid orders of one currency: how many, and what they come to. */
export interface UnpaidOrderTotal {
  readonly currency: string;
  readonly count: number;
  readonly amount: number;
}

/**
 * Sums a store's orders still waiting for their payment by a method, per currency (the
 * payouts page's "bank transfers to confirm", P5-07): not paid, not cancelled.
 *
 * @param client - The database client.
 * @param userId - The member.
 * @param storeId - The store.
 * @param paymentMethod - The method, e.g. `bank_transfer`.
 * @returns One total per currency, the largest count first.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN` (orders: view).
 * @see listStoreOrders - the orders themselves (its `unpaid` tab).
 */
export async function sumUnpaidStoreOrders(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  paymentMethod: PaymentMethod,
): Promise<UnpaidOrderTotal[]> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, (tx) =>
    tx
      .select({
        currency: orders.currency,
        count: sql<number>`count(*)`.mapWith(Number),
        amount: sql<number>`coalesce(sum(${orders.total}), 0)`.mapWith(Number),
      })
      .from(orders)
      .where(and(eq(orders.paymentMethod, paymentMethod), buildTabCondition('unpaid')))
      .groupBy(orders.currency)
      .orderBy(desc(sql`count(*)`)),
  );
}

/**
 * Lists the store's orders, newest first: a tab (all, to confirm, unpaid, cancelled), a
 * search by number, name, phone or email, a way to pay and a date range, a page at a time,
 * with each tab's count under the same search and filters.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs orders: view).
 * @param storeId - The store.
 * @param query - The tab, search, filters and page.
 * @returns The page.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function listStoreOrders(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: OrderListQuery = {},
): Promise<OrderListPage> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  const parsed = LIST_QUERY.safeParse(query);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'query'));
  }
  const { tab, search, paymentMethod, createdFrom, createdBefore, customerId, page, pageSize } =
    parsed.data;
  const filters = and(
    customerId ? eq(orders.customerId, customerId) : undefined,
    buildSearchCondition(search),
    paymentMethod ? eq(orders.paymentMethod, paymentMethod) : undefined,
    createdFrom ? gte(orders.createdAt, createdFrom) : undefined,
    createdBefore ? lt(orders.createdAt, createdBefore) : undefined,
  );
  return runInTenantContext(client, context, async (tx) => {
    const where = and(filters, buildTabCondition(tab));
    const rows = await tx
      .select()
      .from(orders)
      .where(where)
      .orderBy(desc(orders.createdAt), desc(orders.number))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    const [tally] = await tx
      .select({
        all: count(),
        toConfirm: sql<number>`count(*) filter (where ${buildTabCondition('toConfirm')})`.mapWith(
          Number,
        ),
        unpaid: sql<number>`count(*) filter (where ${buildTabCondition('unpaid')})`.mapWith(Number),
        unfulfilled:
          sql<number>`count(*) filter (where ${buildTabCondition('unfulfilled')})`.mapWith(Number),
        cancelled: sql<number>`count(*) filter (where ${buildTabCondition('cancelled')})`.mapWith(
          Number,
        ),
      })
      .from(orders)
      .where(filters);
    const counts = tally ?? { all: 0, toConfirm: 0, unpaid: 0, unfulfilled: 0, cancelled: 0 };
    const total = counts[tab];
    const units = rows.length
      ? await tx
          .select({
            orderId: orderLines.orderId,
            units: sql<number>`sum(${orderLines.quantity})`.mapWith(Number),
          })
          .from(orderLines)
          .where(
            inArray(
              orderLines.orderId,
              rows.map((row) => row.id),
            ),
          )
          .groupBy(orderLines.orderId)
      : [];
    return {
      items: rows.map((row) => ({
        id: row.id,
        storeId,
        number: row.number,
        createdAt: row.createdAt,
        customerName: `${row.shippingAddress.firstName} ${row.shippingAddress.lastName}`,
        phone: row.phone,
        currency: row.currency,
        total: row.total,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        status: row.status,
        fulfillmentStatus: row.fulfillmentStatus,
        itemCount: units.find((entry) => entry.orderId === row.id)?.units ?? 0,
      })),
      total,
      page,
      pageSize,
      pageCount: Math.ceil(total / pageSize),
      counts,
    };
  });
}

/**
 * Picks a part's lines from rows of several parts.
 *
 * @param rows - Lines with their part.
 * @param partId - The part.
 * @returns Its lines.
 */
function selectPartLines(
  rows: readonly { partId: string; orderLineId: string; quantity: number }[],
  partId: string,
): OrderPartLine[] {
  return rows
    .filter((row) => row.partId === partId)
    .map((row) => ({ orderLineId: row.orderLineId, quantity: row.quantity }));
}

/**
 * Reads an order with its lines and timeline (oldest event first).
 *
 * @param tx - The store's transaction.
 * @param orderId - The order.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`.
 */
export async function collectStoreOrder(
  tx: TenantTransaction,
  orderId: string,
): Promise<StoreOrder> {
  if (!z.uuid().safeParse(orderId).success) throw new OrderError('NOT_FOUND');
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw new OrderError('NOT_FOUND');
  const lines = await tx
    .select()
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .orderBy(asc(orderLines.position));
  const shipments = await tx
    .select()
    .from(orderFulfillments)
    .where(eq(orderFulfillments.orderId, orderId))
    .orderBy(asc(orderFulfillments.createdAt), asc(orderFulfillments.id));
  const shipped =
    shipments.length === 0
      ? []
      : await tx
          .select()
          .from(orderFulfillmentLines)
          .where(
            inArray(
              orderFulfillmentLines.fulfillmentId,
              shipments.map((shipment) => shipment.id),
            ),
          );
  const returnRows = await tx
    .select()
    .from(orderReturns)
    .where(eq(orderReturns.orderId, orderId))
    .orderBy(asc(orderReturns.createdAt), asc(orderReturns.id));
  const returnLines = await tx
    .select({
      partId: orderReturnLines.returnId,
      orderLineId: orderReturnLines.orderLineId,
      quantity: orderReturnLines.quantity,
    })
    .from(orderReturnLines)
    .innerJoin(orderReturns, eq(orderReturns.id, orderReturnLines.returnId))
    .where(eq(orderReturns.orderId, orderId));
  const refundRows = await tx
    .select()
    .from(orderRefunds)
    .where(eq(orderRefunds.orderId, orderId))
    .orderBy(asc(orderRefunds.createdAt), asc(orderRefunds.id));
  const refundLines = await tx
    .select({
      partId: orderRefundLines.refundId,
      orderLineId: orderRefundLines.orderLineId,
      quantity: orderRefundLines.quantity,
    })
    .from(orderRefundLines)
    .innerJoin(orderRefunds, eq(orderRefunds.id, orderRefundLines.refundId))
    .where(eq(orderRefunds.orderId, orderId));
  const returns = returnRows.map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    reason: row.reason,
    restockLocationId: row.restockLocationId,
    createdAt: row.createdAt,
    receivedAt: row.receivedAt,
    closedAt: row.closedAt,
    lines: selectPartLines(returnLines, row.id),
  }));
  const refunds = refundRows.map((row) => ({
    id: row.id,
    returnId: row.returnId,
    status: row.status,
    method: row.method,
    amount: row.amount,
    shippingAmount: row.shippingAmount,
    reason: row.reason,
    requestedBy: row.requestedBy,
    decidedBy: row.decidedBy,
    createdAt: row.createdAt,
    decidedAt: row.decidedAt,
    lines: selectPartLines(refundLines, row.id),
  }));
  const events = await tx
    .select()
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId))
    .orderBy(asc(orderEvents.createdAt), asc(orderEvents.id));
  return {
    id: order.id,
    storeId: order.storeId,
    number: order.number,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    totals: describeOrderTotals(order),
    email: order.email,
    phone: order.phone,
    shippingAddress: order.shippingAddress,
    shippingRate: order.shippingRate,
    note: order.note,
    marketingConsent: order.marketingConsent,
    locale: order.locale,
    lines: lines.map((line) => ({
      id: line.id,
      variantId: line.variantId,
      productTitle: line.productTitle,
      variantTitle: line.variantTitle,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
      fulfilledQuantity: shipped
        .filter((item) => item.orderLineId === line.id)
        .reduce((sum, item) => sum + item.quantity, 0),
      returnedQuantity: sumOrderLineUnits(returns, line.id, (part) => part.status !== 'declined'),
      refundedQuantity: sumOrderLineUnits(refunds, line.id, (part) => part.status === 'completed'),
      countsStock: line.countsStock,
    })),
    customerId: order.customerId,
    fulfillmentStatus: order.fulfillmentStatus,
    fulfillments: shipments.map((shipment) => ({
      id: shipment.id,
      locationId: shipment.locationId,
      carrier: shipment.carrier,
      trackingNumber: shipment.trackingNumber,
      status: shipment.status,
      createdAt: shipment.createdAt,
      deliveredAt: shipment.deliveredAt,
      carrierAppId: shipment.carrierAppId,
      trackingUrl: shipment.trackingUrl,
      labelUrl: shipment.labelUrl,
      labelCost: shipment.labelCost,
      trackingStatus: shipment.trackingStatus,
      trackingUpdatedAt: shipment.trackingUpdatedAt,
      codAmount: shipment.codAmount,
      remittedAt: shipment.remittedAt,
      remittanceBatch: shipment.remittanceBatch,
      lines: shipped
        .filter((item) => item.fulfillmentId === shipment.id)
        .map((item) => ({ orderLineId: item.orderLineId, quantity: item.quantity })),
    })),
    returns,
    refunds,
    refunded: order.refunded,
    events: events.map((event) => ({
      id: event.id,
      kind: event.kind,
      actorType: event.actorType,
      actorName: event.actorName,
      note: event.note,
      createdAt: event.createdAt,
    })),
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt,
    cancelledAt: order.cancelledAt,
  };
}

/**
 * Reads one of the store's orders with its lines and timeline (screen 17).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs orders: view).
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function findStoreOrder(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  orderId: string,
): Promise<StoreOrder> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, (tx) => collectStoreOrder(tx, orderId));
}

/**
 * Changes an order's status when it is one of `from`, and writes the event, in one
 * transaction; refused when the order is not (any longer) in one of them.
 *
 * @param client - The database client.
 * @param context - The member's context in the store.
 * @param orderId - The order.
 * @param change - The statuses it may come from, what it becomes, and the event.
 * @param change.from - The statuses it may be in.
 * @param change.set - The columns to change.
 * @param change.kind - The timeline event.
 * @param change.actor - Who changed it.
 * @param change.note - The event's note.
 * @param change.after - More work in the same transaction (giving back stock).
 * @returns The order as it now is.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE`.
 */
async function applyOrderChange(
  client: DatabaseClient,
  context: { readonly accountId: string; readonly storeId: string; readonly userId?: string },
  orderId: string,
  change: {
    readonly from: readonly OrderStatus[];
    /** Whether only an order with nothing shipped may change (a cancellation, P4-07). */
    readonly unshippedOnly?: boolean;
    readonly set: Partial<typeof orders.$inferInsert>;
    readonly kind: OrderEventKind;
    readonly actor: OrderActor;
    readonly note?: string | null;
    readonly after?: (tx: TenantTransaction, order: OrderRow) => Promise<void>;
  },
): Promise<StoreOrder> {
  if (!z.uuid().safeParse(orderId).success) throw new OrderError('NOT_FOUND');
  return runInTenantContext(client, context, async (tx) => {
    const [changed] = await tx
      .update(orders)
      .set(change.set)
      .where(
        and(
          eq(orders.id, orderId),
          inArray(orders.status, [...change.from]),
          change.unshippedOnly ? eq(orders.fulfillmentStatus, 'unfulfilled') : undefined,
        ),
      )
      .returning();
    if (!changed) {
      const [exists] = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.id, orderId));
      throw new OrderError(exists ? 'INVALID_STATE' : 'NOT_FOUND');
    }
    await change.after?.(tx, changed);
    await recordOrderEvent(tx, {
      orderId,
      storeId: context.storeId,
      kind: change.kind,
      actor: change.actor,
      note: change.note ?? null,
    });
    return collectStoreOrder(tx, orderId);
  });
}

/**
 * Marks a bank-transfer order paid once the money arrived: it becomes paid and confirmed,
 * and `order.paid` is recorded.
 *
 * @param client - The database client.
 * @param member - Who marks it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not a transfer awaiting payment).
 */
export async function markOrderPaid(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
): Promise<StoreOrder> {
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  return applyOrderChange(client, context, orderId, {
    from: ['awaiting_payment'],
    set: { status: 'confirmed', paymentStatus: 'paid', confirmedAt: new Date() },
    kind: 'markedPaid',
    actor: { type: 'member', ...member },
    after: async (tx, order) => {
      await recordOutboxEvent(tx, storeId, {
        kind: 'order.paid',
        payload: { orderId: order.id, number: order.number },
      });
    },
  });
}

/**
 * Confirms a cash-on-delivery order by hand, without the shopper's code (after a call), and
 * drops the code it was waiting for.
 *
 * @param client - The database client.
 * @param member - Who confirms it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE` (not waiting for its code).
 */
export async function confirmOrderManually(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
): Promise<StoreOrder> {
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  return applyOrderChange(client, context, orderId, {
    from: ['unconfirmed'],
    set: { status: 'confirmed', confirmedAt: new Date() },
    kind: 'confirmedManually',
    actor: { type: 'member', ...member },
    after: async (tx, order) => {
      await tx.delete(orderConfirmationCodes).where(eq(orderConfirmationCodes.orderId, order.id));
      await recordOutboxEvent(tx, storeId, {
        kind: 'order.confirmed',
        payload: { orderId: order.id, number: order.number },
      });
    },
  });
}

/**
 * Cancels an order and gives back its reserved units, in its transaction, writing why in
 * its timeline and recording `order.cancelled`.
 *
 * @param client - The database client.
 * @param context - The store's context (with its account, for the stock).
 * @param orderId - The order.
 * @param cancellation - Who cancels it and why.
 * @param cancellation.actor - A member, or the platform when its time ran out.
 * @param cancellation.reason - Why.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE` (already cancelled, or fulfilled).
 */
async function applyOrderCancellation(
  client: DatabaseClient,
  context: { readonly accountId: string; readonly storeId: string; readonly userId?: string },
  orderId: string,
  cancellation: { readonly actor: OrderActor; readonly reason: string | null },
): Promise<StoreOrder> {
  return applyOrderChange(client, context, orderId, {
    from: CANCELLABLE_STATUSES,
    unshippedOnly: true,
    set: { status: 'cancelled', cancelledAt: new Date() },
    kind: 'cancelled',
    actor: cancellation.actor,
    note: cancellation.reason,
    after: async (tx, order) => {
      const held = await tx
        .select({
          variantId: orderLines.variantId,
          locationId: orderAllocations.locationId,
          quantity: orderAllocations.quantity,
        })
        .from(orderAllocations)
        .innerJoin(orderLines, eq(orderLines.id, orderAllocations.orderLineId))
        .where(eq(orderLines.orderId, order.id));
      await releaseOrderStock(tx, context.storeId, held);
      await tx.delete(orderConfirmationCodes).where(eq(orderConfirmationCodes.orderId, order.id));
      if (order.customerId) {
        await applyCustomerOrderTotals(tx, order.customerId, {
          orders: -1,
          spent: -(order.total - order.refunded),
        });
      }
      await recordOutboxEvent(tx, context.storeId, {
        kind: 'order.cancelled',
        payload: {
          orderId: order.id,
          number: order.number,
          automatic: cancellation.actor.type === 'system',
        },
      });
    },
  });
}

/**
 * Cancels one of the store's orders with a reason; its reserved units go back on sale.
 *
 * @param client - The database client.
 * @param member - Who cancels it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param reason - Why (up to 500 characters; may be empty).
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (`reason`), `INVALID_STATE`.
 */
export async function cancelOrder(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  reason: string,
): Promise<StoreOrder> {
  const text = reason.trim();
  if (text.length > MAX_CANCEL_REASON_LENGTH) throw new OrderError('VALIDATION', 'reason');
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  return applyOrderCancellation(client, context, orderId, {
    actor: { type: 'member', ...member },
    reason: text === '' ? null : text,
  });
}

/**
 * Writes a team note in an order's timeline; the shopper never sees it.
 *
 * @param client - The database client.
 * @param member - Who writes it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param note - The note (1 to 2000 characters).
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (`note`).
 */
export async function addOrderNote(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  note: string,
): Promise<StoreOrder> {
  const text = note.trim();
  if (text === '' || text.length > MAX_ORDER_NOTE_LENGTH)
    throw new OrderError('VALIDATION', 'note');
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  return runInTenantContext(client, context, async (tx) => {
    await collectStoreOrder(tx, orderId);
    await recordOrderEvent(tx, {
      orderId,
      storeId,
      kind: 'note',
      actor: { type: 'member', ...member },
      note: text,
    });
    return collectStoreOrder(tx, orderId);
  });
}

/**
 * Cancels the orders whose time ran out, across stores (P4-06): cash-on-delivery orders not
 * confirmed within the store's hours, transfers not paid within its days. Each is cancelled
 * in its own store's context, so one failing leaves the others; one confirmed or paid in the
 * meantime is left as it is.
 *
 * @param client - The database client (app role).
 * @returns How many orders were cancelled.
 * @see startOrderExpiryChecker - runs it every minute in the worker.
 */
export async function cancelExpiredOrders(client: DatabaseClient): Promise<number> {
  const expired = await client.db.execute<{
    account_id: string;
    store_id: string;
    order_id: string;
  }>(sql`select account_id, store_id, order_id from list_expired_orders()`);
  let cancelled = 0;
  for (const row of expired) {
    try {
      await applyOrderCancellation(
        client,
        { accountId: row.account_id, storeId: row.store_id },
        row.order_id,
        { actor: { type: 'system' }, reason: null },
      );
      cancelled += 1;
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
    }
  }
  return cancelled;
}

/**
 * Runs `cancelExpiredOrders` now and then every minute until stopped; a failed run is logged
 * and the next one tries again. Stopping waits for a run in progress.
 *
 * @param client - The database client.
 * @param log - Where a failure is reported.
 * @param intervalMs - How often (a minute by default).
 * @returns A function that stops it.
 * @see cancelExpiredOrders - one run.
 */
export function startOrderExpiryChecker(
  client: DatabaseClient,
  log: (message: string) => void,
  intervalMs = 60_000,
): () => Promise<void> {
  return startRepeatingPass(() => cancelExpiredOrders(client), {
    label: 'order expiry',
    log,
    intervalMs,
  });
}
