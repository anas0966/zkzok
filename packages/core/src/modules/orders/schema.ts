/**
 * Orders' tables (P4-05): the order with its fixed snapshot (amounts, contact, address, the
 * chosen rate), its lines as sold, where each line's units are reserved, the cash-on-delivery
 * code, each store's last order number, and the order's timeline (P4-06). All under the store's row-level security; the
 * checkout writes them in the store's context, the admin reads them from P4-06.
 * @module orders
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { OrderEventKind, OrderStatus, PaymentMethod } from './rules.ts';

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
}

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The store's order number, from 1001. */
    number: integer('number').notNull(),
    /** From the checkout page: the same key answers the same order. */
    idempotencyKey: text('idempotency_key').notNull(),
    status: text('status').$type<OrderStatus>().notNull(),
    paymentMethod: text('payment_method').$type<PaymentMethod>().notNull(),
    paymentStatus: text('payment_status').$type<'pending' | 'paid'>().notNull().default('pending'),
    currency: text('currency').notNull(),
    subtotal: bigint('subtotal', { mode: 'number' }).notNull(),
    shipping: bigint('shipping', { mode: 'number' }).notNull(),
    codFee: bigint('cod_fee', { mode: 'number' }).notNull(),
    tax: bigint('tax', { mode: 'number' }).notNull(),
    taxIncluded: boolean('tax_included').notNull(),
    total: bigint('total', { mode: 'number' }).notNull(),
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
    check(
      'orders_status_check',
      sql`${table.status} in ('unconfirmed', 'awaiting_payment', 'confirmed', 'cancelled')`,
    ),
    check('orders_payment_method_check', sql`${table.paymentMethod} in ('cod', 'bank_transfer')`),
    check('orders_payment_status_check', sql`${table.paymentStatus} in ('pending', 'paid')`),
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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('order_events_order_idx').on(table.orderId, table.createdAt),
    check('order_events_actor_check', sql`${table.actorType} in ('shopper', 'member', 'system')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
