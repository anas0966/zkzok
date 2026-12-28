/**
 * The shopper's orders in their account (P4-08c; screens 124, 34): the orders of their
 * customer, one of them with its shipments and returns, and a return they ask for (lines,
 * reason and note, the owner's decision). Always through the customer of the shopper's
 * session, never through an order's id: an order of another customer reads as not found.
 * Nothing only the team sees (notes, member names, refunds' details) is given.
 * @module orders
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, count, desc, eq, inArray, sum } from 'drizzle-orm';
import { z } from 'zod';
import { collectStoreOrder, type StoreOrder } from './admin.ts';
import { OrderError } from './errors.ts';
import { applyOrderReturn, runLockedOrderChange, ORDER_PART_LINES } from './returns.ts';
import {
  MAX_RETURN_REASON_LENGTH,
  describeOrderTotals,
  type FulfillmentStatus,
  type OrderStatus,
  type OrderTotals,
  type PaymentStatus,
  type ReturnStatus,
} from './rules.ts';
import { orderLines, orders, type OrderAddress, type OrderShippingRate } from './schema.ts';

/** How many orders a page of the shopper's list holds. */
export const CUSTOMER_ORDERS_PAGE_SIZE = 10;

/** The longest note a shopper may add to their return request. */
export const MAX_CUSTOMER_RETURN_NOTE = 1000;

/** One order in the shopper's list (screen 124). */
export interface CustomerOrderListItem {
  readonly number: number;
  readonly createdAt: Date;
  readonly status: OrderStatus;
  readonly paymentStatus: PaymentStatus;
  readonly fulfillmentStatus: FulfillmentStatus;
  readonly currency: string;
  readonly total: number;
  /** Units ordered. */
  readonly itemCount: number;
}

/** A page of the shopper's orders. */
export interface CustomerOrderPage {
  readonly items: readonly CustomerOrderListItem[];
  readonly page: number;
  readonly pageCount: number;
}

/**
 * Lists the orders of a customer, newest first (screen 124).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param customerId - The customer of the shopper's session.
 * @param page - The page, from 1.
 * @returns The page.
 */
export async function listCustomerOrders(
  client: DatabaseClient,
  storeId: string,
  customerId: string,
  page: number,
): Promise<CustomerOrderPage> {
  const wanted = Number.isInteger(page) && page >= 1 ? page : 1;
  const where = and(eq(orders.storeId, storeId), eq(orders.customerId, customerId));
  return runInTenantContext(client, { storeId }, async (tx) => {
    const [total] = await tx.select({ value: count() }).from(orders).where(where);
    const rows = await tx
      .select()
      .from(orders)
      .where(where)
      .orderBy(desc(orders.createdAt), desc(orders.number))
      .limit(CUSTOMER_ORDERS_PAGE_SIZE)
      .offset((wanted - 1) * CUSTOMER_ORDERS_PAGE_SIZE);
    const ids = rows.map((row) => row.id);
    const counted =
      ids.length === 0
        ? []
        : await tx
            .select({
              orderId: orderLines.orderId,
              units: sum(orderLines.quantity).mapWith(Number),
            })
            .from(orderLines)
            .where(inArray(orderLines.orderId, ids))
            .groupBy(orderLines.orderId);
    const units = new Map(counted.map((entry) => [entry.orderId, entry.units]));
    return {
      items: rows.map((row) => ({
        number: row.number,
        createdAt: row.createdAt,
        status: row.status,
        paymentStatus: row.paymentStatus,
        fulfillmentStatus: row.fulfillmentStatus,
        currency: row.currency,
        total: describeOrderTotals(row).total,
        itemCount: units.get(row.id) ?? 0,
      })),
      page: wanted,
      pageCount: Math.max(1, Math.ceil((total?.value ?? 0) / CUSTOMER_ORDERS_PAGE_SIZE)),
    };
  });
}

/** One of the shopper's orders (screen 34): what they bought, where it is, and its returns. */
export interface CustomerOrder {
  readonly number: number;
  readonly createdAt: Date;
  readonly status: OrderStatus;
  readonly paymentMethod: StoreOrder['paymentMethod'];
  readonly paymentStatus: PaymentStatus;
  readonly fulfillmentStatus: FulfillmentStatus;
  readonly currency: string;
  readonly totals: OrderTotals;
  readonly refunded: number;
  readonly shippingAddress: OrderAddress;
  readonly shippingRate: OrderShippingRate;
  readonly lines: readonly {
    readonly id: string;
    readonly productTitle: string;
    readonly variantTitle: string | null;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly lineTotal: number;
    /** Units shipped and not in a return: what may still be asked back. */
    readonly returnableQuantity: number;
  }[];
  readonly shipments: readonly {
    readonly carrier: string | null;
    readonly trackingNumber: string | null;
    /** Where the shopper follows it at the carrier (a label bought there, P5-08). */
    readonly trackingUrl: string | null;
    readonly status: StoreOrder['fulfillments'][number]['status'];
    readonly createdAt: Date;
    readonly deliveredAt: Date | null;
  }[];
  readonly returns: readonly {
    readonly number: number;
    readonly status: ReturnStatus;
    readonly reason: string;
    readonly createdAt: Date;
    readonly lines: readonly { readonly orderLineId: string; readonly quantity: number }[];
  }[];
  /** Whether a return may be asked for now (confirmed, something shipped and not returned). */
  readonly canRequestReturn: boolean;
}

/**
 * Builds the shopper's view of an order: without what only the team sees.
 *
 * @param order - The order as the admin reads it.
 * @returns The shopper's view.
 */
function buildCustomerOrder(order: StoreOrder): CustomerOrder {
  const lines = order.lines.map((line) => ({
    id: line.id,
    productTitle: line.productTitle,
    variantTitle: line.variantTitle,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal,
    returnableQuantity: Math.max(0, line.fulfilledQuantity - line.returnedQuantity),
  }));
  return {
    number: order.number,
    createdAt: order.createdAt,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    currency: order.currency,
    totals: order.totals,
    refunded: order.refunded,
    shippingAddress: order.shippingAddress,
    shippingRate: order.shippingRate,
    lines,
    shipments: order.fulfillments.map((shipment) => ({
      carrier: shipment.carrier,
      trackingNumber: shipment.trackingNumber,
      trackingUrl: shipment.trackingUrl,
      status: shipment.status,
      createdAt: shipment.createdAt,
      deliveredAt: shipment.deliveredAt,
    })),
    returns: order.returns.map((entry) => ({
      number: entry.number,
      status: entry.status,
      reason: entry.reason,
      createdAt: entry.createdAt,
      lines: entry.lines.map((line) => ({
        orderLineId: line.orderLineId,
        quantity: line.quantity,
      })),
    })),
    canRequestReturn:
      order.status === 'confirmed' && lines.some((line) => line.returnableQuantity > 0),
  };
}

/**
 * Finds the id of a customer's order by its number.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param customerId - The customer of the shopper's session.
 * @param number - The order's number.
 * @returns The order's id.
 * @throws OrderError `NOT_FOUND` for no such order of this customer.
 */
async function requireCustomerOrderId(
  client: DatabaseClient,
  storeId: string,
  customerId: string,
  number: number,
): Promise<string> {
  if (!Number.isSafeInteger(number) || number < 1) throw new OrderError('NOT_FOUND');
  const [found] = await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.storeId, storeId),
          eq(orders.customerId, customerId),
          eq(orders.number, number),
        ),
      ),
  );
  if (!found) throw new OrderError('NOT_FOUND');
  return found.id;
}

/**
 * Reads one of the shopper's orders by its number (screen 34).
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param customerId - The customer of the shopper's session.
 * @param number - The order's number.
 * @returns The order.
 * @throws OrderError `NOT_FOUND` for no such order of this customer.
 */
export async function readCustomerOrder(
  client: DatabaseClient,
  storeId: string,
  customerId: string,
  number: number,
): Promise<CustomerOrder> {
  const orderId = await requireCustomerOrderId(client, storeId, customerId, number);
  return buildCustomerOrder(
    await runInTenantContext(client, { storeId }, (tx) => collectStoreOrder(tx, orderId)),
  );
}

const CUSTOMER_RETURN_INPUT = z.object({
  lines: ORDER_PART_LINES.min(1),
  reason: z.string().trim().min(1).max(MAX_RETURN_REASON_LENGTH),
  note: z
    .string()
    .trim()
    .max(MAX_CUSTOMER_RETURN_NOTE)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});

export type CustomerReturnInput = z.input<typeof CUSTOMER_RETURN_INPUT>;

/**
 * Asks for a return of one of the shopper's orders (screen 34): the units per line, a reason
 * and a note. It waits for the merchant's approval like any return.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @param customerId - The customer of the shopper's session.
 * @param number - The order's number.
 * @param input - The units per line, the reason, and the note.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`; `VALIDATION` naming the field; `INVALID_STATE`.
 * @see applyOrderReturn - the write, shared with the merchant's return.
 */
export async function requestCustomerOrderReturn(
  client: DatabaseClient,
  storeId: string,
  customerId: string,
  number: number,
  input: CustomerReturnInput,
): Promise<CustomerOrder> {
  const parsed = CUSTOMER_RETURN_INPUT.safeParse(input);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'input'));
  }
  const orderId = await requireCustomerOrderId(client, storeId, customerId, number);
  const order = await runLockedOrderChange(client, { storeId }, orderId, (tx, current) =>
    applyOrderReturn(tx, storeId, current, {
      lines: parsed.data.lines,
      reason: parsed.data.reason,
      customerNote: parsed.data.note,
      actor: { type: 'shopper' },
    }),
  );
  return buildCustomerOrder(order);
}
