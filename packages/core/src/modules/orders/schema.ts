/**
 * Orders' tables (P4-05): the order with its fixed snapshot (amounts, contact, address, the
 * chosen rate), its lines as sold, where each line's units are reserved, the cash-on-delivery
 * code, each store's last order number, and the order's timeline (P4-06). All under the store's row-level security; the
 * checkout writes them in the store's context, the admin reads them from P4-06.
 * @module orders
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import type { ShipmentTrackingStatus } from '@zkzok/app-sdk/shipping';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  type AnyPgColumn,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { customers } from '../customers/index.ts';
import { stores } from '../stores/index.ts';
import type {
  FulfillmentStatus,
  OrderEventKind,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  RefundMethod,
  RefundStatus,
  ReturnStatus,
  ShipmentStatus,
} from './rules.ts';

/** The address an order ships to, as the shopper typed it (checked). */
export interface OrderAddress {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string | null;
  readonly address1: string;
  readonly address2: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly country: string;
  readonly phone: string;
}

/** The shipping rate an order was sold with. */
export interface OrderShippingRate {
  readonly rateId: string;
  readonly name: string;
  readonly minDays: number | null;
  readonly maxDays: number | null;
  /**
   * A live rate's shipping app and service (P5-08), and whether the app priced it (false: its
   * backup price). Absent for a fixed price and on orders before P5-08.
   */
  readonly carrier?: {
    readonly appId: string;
    readonly service: string;
    readonly live: boolean;
  };
}

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The customer of its phone (P4-08); kept when the customer goes. */
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    /** The store's order number, from 1001. */
    number: integer('number').notNull(),
    /** From the checkout page: the same key answers the same order. */
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').$type<OrderStatus>().notNull(),
    paymentMethod: text('payment_method').$type<PaymentMethod>().notNull(),
    paymentStatus: text('payment_status').$type<PaymentStatus>().notNull().default('pending'),
    /** How much has shipped (P4-07). */
    fulfillmentStatus: text('fulfillment_status')
      .$type<FulfillmentStatus>()
      .notNull()
      .default('unfulfilled'),
    currency: text('currency').notNull(),
    subtotal: bigint('subtotal', { mode: 'number' }).notNull(),
    shipping: bigint('shipping', { mode: 'number' }).notNull(),
    codFee: bigint('cod_fee', { mode: 'number' }).notNull(),
    tax: bigint('tax', { mode: 'number' }).notNull(),
    taxIncluded: boolean('tax_included').notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
    /** What completed refunds paid back (P4-07b). */
    refunded: bigint('refunded', { mode: 'number' }).notNull().default(0),
    email: text('email'),
    phone: text('phone').notNull(),
    shippingAddress: jsonb('shipping_address').$type<OrderAddress>().notNull(),
    shippingRate: jsonb('shipping_rate').$type<OrderShippingRate>().notNull(),
    note: text('note'),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    locale: text('locale').$type<'ar' | 'en'>().notNull(),
    /** SHA-256 of the tracking token; the token itself is only in the shopper's link. */
    trackingTokenHash: text('tracking_token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (table) => [
    unique('orders_store_number_unique').on(table.storeId, table.number),
    unique('orders_store_idempotency_unique').on(table.storeId, table.idempotencyKey),
    index('orders_store_created_idx').on(table.storeId, table.createdAt),
    index('orders_customer_idx').on(table.customerId),
    check(
      'orders_status_check',
      sql`${table.status} in ('unconfirmed', 'awaiting_payment', 'confirmed', 'cancelled')`,
    ),
    check(
      'orders_payment_method_check',
      sql`${table.paymentMethod} in ('cod', 'bank_transfer', 'card')`,
    ),
    check(
      'orders_payment_status_check',
      sql`${table.paymentStatus} in ('pending', 'paid', 'partially_refunded', 'refunded')`,
    ),
    check(
      'orders_refunded_check',
      sql`${table.refunded} >= 0 and ${table.refunded} <= ${table.total}`,
    ),
    check(
      'orders_fulfillment_status_check',
      sql`${table.fulfillmentStatus} in ('unfulfilled', 'partial', 'fulfilled')`,
    ),
    check(
      'orders_amounts_check',
      sql`${table.subtotal} >= 0 and ${table.shipping} >= 0 and ${table.codFee} >= 0 and ${table.tax} >= 0 and ${table.total} >= 0`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * The columns every row of an order carries: its order (deleted with it) and its store
 * (under whose row-level security it lives).
 *
 * @returns The two columns, for a table's definition.
 */
function createOrderRowColumns() {
  return {
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
  };
}

export const orderLines = pgTable(
  'order_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createOrderRowColumns(),
    /** The catalog's variant (no cross-module key: a deleted product keeps its orders). */
    variantId: uuid('variant_id').notNull(),
    productTitle: text('product_title').notNull(),
    variantTitle: text('variant_title'),
    quantity: integer('quantity').notNull(),
    unitPrice: bigint('unit_price', { mode: 'number' }).notNull(),
    lineTotal: bigint('line_total', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    /** Whether the variant counted stock when ordered: a received return restocks it (P4-07b). */
    countsStock: boolean('counts_stock').notNull().default(true),
  },
  (table) => [
    index('order_lines_order_idx').on(table.orderId),
    check('order_lines_quantity_check', sql`${table.quantity} > 0`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** Units of a line reserved at a location, given back on cancel (P4-06). */
export const orderAllocations = pgTable(
  'order_allocations',
  {
    orderLineId: uuid('order_line_id')
      .notNull()
      .references(() => orderLines.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The inventory's location (read through its index). */
    locationId: uuid('location_id').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (table) => [
    index('order_allocations_line_idx').on(table.orderLineId),
    check('order_allocations_quantity_check', sql`${table.quantity} > 0`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A cash-on-delivery order's code: its HMAC, tries and last send. */
export const orderConfirmationCodes = pgTable(
  'order_confirmation_codes',
  {
    orderId: uuid('order_id')
      .primaryKey()
      .references(() => orders.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** The channel that delivered it (`whatsapp`, `sms`). */
    channel: text('channel'),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/** Each store's last order number, raised in the order's transaction. */
export const storeOrderCounters = pgTable(
  'store_order_counters',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'cascade' }),
    lastNumber: integer('last_number').notNull(),
    /** The last return number taken (R-1001 first, P4-07c). */
    lastReturnNumber: integer('last_return_number').notNull().default(1000),
  },
  (table) => [...createStoreScopedPolicies(table.storeId)],
).enableRLS();

/** Who wrote a timeline event. */
export type OrderEventActor = 'shopper' | 'member' | 'system';

/**
 * An order's timeline (P4-06): what happened to it and who did it, and the team's own notes,
 * which the shopper never sees. Never changed once written.
 */
export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createOrderRowColumns(),
    kind: text('kind').$type<OrderEventKind>().notNull(),
    actorType: text('actor_type').$type<OrderEventActor>().notNull(),
    /** The member, for `member` events (no key: a member who leaves keeps their events). */
    actorUserId: uuid('actor_user_id'),
    /** Their name when they acted. */
    actorName: text('actor_name'),
    /** A note's text, or why an order was cancelled. */
    note: text('note'),
    /** The row's own time, not its transaction's: events of one change keep their order. */
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index('order_events_order_idx').on(table.orderId, table.createdAt),
    check('order_events_actor_check', sql`${table.actorType} in ('shopper', 'member', 'system')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A shipment of an order (P4-07): units of its lines sent from one location, with the
 * carrier and tracking number typed by hand, then marked delivered; or with a label bought
 * from a shipping app, followed by its tracking and its cash remittance (P5-08).
 */
export const orderFulfillments = pgTable(
  'order_fulfillments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createOrderRowColumns(),
    /** The inventory's location it left from (read through its index). */
    locationId: uuid('location_id').notNull(),
    carrier: text('carrier'),
    trackingNumber: text('tracking_number'),
    status: text('status').$type<ShipmentStatus>().notNull().default('shipped'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    /** The shipping app the label was bought from (P5-08); `null` when tracked by hand. */
    carrierAppId: text('carrier_app_id'),
    /** The carrier's id of the shipment, which its tracking and remittances name. */
    shipmentRef: text('shipment_ref'),
    trackingUrl: text('tracking_url'),
    labelUrl: text('label_url'),
    /** What the label cost the merchant, in the order currency's minor unit. */
    labelCost: bigint('label_cost', { mode: 'number' }),
    /** The latest tracking event's state, and when it happened at the carrier. */
    trackingStatus: text('tracking_status').$type<ShipmentTrackingStatus>(),
    trackingUpdatedAt: timestamp('tracking_updated_at', { withTimezone: true }),
    /** The cash the courier collects with this shipment (a cash-on-delivery order). */
    codAmount: bigint('cod_amount', { mode: 'number' }),
    /** When the carrier remitted that cash, in which batch and how much (P5-08). */
    remittedAt: timestamp('remitted_at', { withTimezone: true }),
    remittanceBatch: text('remittance_batch'),
    remittedAmount: bigint('remitted_amount', { mode: 'number' }),
  },
  (table) => [
    index('order_fulfillments_order_idx').on(table.orderId),
    uniqueIndex('order_fulfillments_shipment_unique')
      .on(table.storeId, table.carrierAppId, table.shipmentRef)
      .where(sql`${table.shipmentRef} is not null`),
    check('order_fulfillments_status_check', sql`${table.status} in ('shipped', 'delivered')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * The columns of a part's line (a shipment's, a return's, a refund's): the order line, the
 * store (under whose row-level security it lives) and the units.
 *
 * @returns The columns, beside the part's own key.
 */
function createPartLineColumns() {
  return {
    orderLineId: uuid('order_line_id')
      .notNull()
      .references(() => orderLines.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    quantity: integer('quantity').notNull(),
  };
}

/**
 * A part line table's key (one row per part and line), its line index, its positive units,
 * and the store's policies.
 *
 * @param name - The table's name, prefixing the constraints'.
 * @param table - The table's columns.
 * @param partColumn - The part's key column.
 * @returns The constraints.
 */
function createPartLineConstraints(
  name: string,
  table: { orderLineId: AnyPgColumn; storeId: AnyPgColumn; quantity: AnyPgColumn },
  partColumn: AnyPgColumn,
) {
  return [
    primaryKey({ columns: [partColumn, table.orderLineId] }),
    index(`${name}_line_idx`).on(table.orderLineId),
    check(`${name}_quantity_check`, sql`${table.quantity} > 0`),
    ...createStoreScopedPolicies(table.storeId),
  ];
}

/** Units of an order line in a shipment. */
export const orderFulfillmentLines = pgTable(
  'order_fulfillment_lines',
  {
    fulfillmentId: uuid('fulfillment_id')
      .notNull()
      .references(() => orderFulfillments.id, { onDelete: 'cascade' }),
    ...createPartLineColumns(),
  },
  (table) => createPartLineConstraints('order_fulfillment_lines', table, table.fulfillmentId),
).enableRLS();

/**
 * A return of shipped units (P4-07b): requested, approved or declined, received (restocked at
 * a location or not), then closed.
 */
export const orderReturns = pgTable(
  'order_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createOrderRowColumns(),
    /** The store's return number, shown R-1001 (P4-07c). */
    number: integer('number').notNull(),
    status: text('status').$type<ReturnStatus>().notNull().default('requested'),
    reason: text('reason').notNull(),
    /** The shopper's note when they asked for it from their account (P4-08c). */
    customerNote: text('customer_note'),
    /** Where its units went back to stock; none when they did not (damaged). */
    restockLocationId: uuid('restock_location_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    index('order_returns_order_idx').on(table.orderId),
    unique('order_returns_store_number_unique').on(table.storeId, table.number),
    index('order_returns_store_status_idx').on(table.storeId, table.status, table.createdAt),
    check(
      'order_returns_status_check',
      sql`${table.status} in ('requested', 'approved', 'declined', 'received', 'closed')`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** Units of an order line in a return. */
export const orderReturnLines = pgTable(
  'order_return_lines',
  {
    returnId: uuid('return_id')
      .notNull()
      .references(() => orderReturns.id, { onDelete: 'cascade' }),
    ...createPartLineColumns(),
  },
  (table) => createPartLineConstraints('order_return_lines', table, table.returnId),
).enableRLS();

/**
 * A refund recorded on an order (P4-07b): paid back by bank transfer or in cash outside the
 * platform. A member with a refund limit records it awaiting approval.
 */
export const orderRefunds = pgTable(
  'order_refunds',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createOrderRowColumns(),
    returnId: uuid('return_id').references(() => orderReturns.id, { onDelete: 'set null' }),
    status: text('status').$type<RefundStatus>().notNull(),
    method: text('method').$type<RefundMethod>().notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    /** The shipping paid back, within the amount. */
    shippingAmount: bigint('shipping_amount', { mode: 'number' }).notNull().default(0),
    reason: text('reason').notNull(),
    requestedBy: uuid('requested_by').notNull(),
    decidedBy: uuid('decided_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (table) => [
    index('order_refunds_order_idx').on(table.orderId),
    check(
      'order_refunds_status_check',
      sql`${table.status} in ('pending_approval', 'processing', 'completed', 'declined', 'failed')`,
    ),
    check(
      'order_refunds_method_check',
      sql`${table.method} in ('bank_transfer', 'cash', 'original_payment')`,
    ),
    check(
      'order_refunds_amount_check',
      sql`${table.amount} > 0 and ${table.shippingAmount} >= 0 and ${table.shippingAmount} <= ${table.amount}`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** Units of an order line a refund pays back. */
export const orderRefundLines = pgTable(
  'order_refund_lines',
  {
    refundId: uuid('refund_id')
      .notNull()
      .references(() => orderRefunds.id, { onDelete: 'cascade' }),
    ...createPartLineColumns(),
  },
  (table) => createPartLineConstraints('order_refund_lines', table, table.refundId),
).enableRLS();
