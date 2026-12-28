/**
 * The payments module's tables (P5-05, ADR-0030): each attempt to pay an order by card, each
 * provider event handled once and each refund sent to a provider. Store-scoped. The
 * connections to payment apps live in the apps module (ADR-0032).
 * @module payments
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { PaymentAttemptStatus, PaymentRefundStatus } from './catalog.ts';

/** One attempt to pay an order by card; a declined card is followed by a new attempt. */
export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    /** The order (orders module); no foreign key across modules (ADR-0014). */
    orderId: uuid('order_id').notNull(),
    attempt: integer('attempt').notNull(),
    appId: text('app_id').notNull(),
    /** Sent with `createPayment`: the same attempt never charges twice. */
    idempotencyKey: text('idempotency_key').notNull(),
    /** The provider's reference, once it answered. */
    providerRef: text('provider_ref'),
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    status: text('status').$type<PaymentAttemptStatus>().notNull().default('pending'),
    failureCode: text('failure_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_attempts_order_attempt_unique').on(table.storeId, table.orderId, table.attempt),
    unique('payment_attempts_idempotency_unique').on(table.idempotencyKey),
    unique('payment_attempts_provider_ref_unique').on(table.appId, table.providerRef),
    index('payment_attempts_order_idx').on(table.orderId),
    check('payment_attempts_amount_check', sql`${table.amount} > 0`),
    check(
      'payment_attempts_status_check',
      sql`${table.status} in ('pending', 'requiresAction', 'succeeded', 'failed', 'canceled')`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A provider event already handled: a repeated webhook does nothing. */
export const paymentEvents = pgTable(
  'payment_events',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    appId: text('app_id').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_events_app_event_unique').on(table.appId, table.eventId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A refund sent to a provider: an order's refund, or a payment that came after its order ended. */
export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    attemptId: uuid('attempt_id')
      .notNull()
      .references(() => paymentAttempts.id),
    /** The order's refund (orders module); `null` for a payment refunded on its own. */
    orderRefundId: uuid('order_refund_id'),
    /** Sent with `refundPayment`: the same refund never pays back twice. */
    idempotencyKey: text('idempotency_key').notNull(),
    providerRef: text('provider_ref'),
    amount: integer('amount').notNull(),
    status: text('status').$type<PaymentRefundStatus>().notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_refunds_idempotency_unique').on(table.idempotencyKey),
    index('payment_refunds_provider_ref_idx').on(table.providerRef),
    check('payment_refunds_amount_check', sql`${table.amount} > 0`),
    check(
      'payment_refunds_status_check',
      sql`${table.status} in ('pending', 'succeeded', 'failed')`,
    ),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
