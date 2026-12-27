/**
 * The payments module's tables (P5-05, ADR-0030): each attempt to pay an order by card, each
 * provider event handled once, each refund sent to a provider, and each store's connection to
 * a payment app with the merchant's keys, encrypted (P5-06, ADR-0031). Store-scoped.
 * @module payments
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import type { PaymentAppMode } from '@zkzok/app-sdk/payments';
import type {
  PaymentAttemptStatus,
  PaymentConnectionStatus,
  PaymentRefundStatus,
} from './catalog.ts';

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

/**
 * A store's connection to a payment app (P5-06, ADR-0031): the merchant's keys and the
 * webhook's secret, sealed with the field cipher for this store and app; only the secret key's
 * last 4 characters and the public key are readable. One per store and app.
 */
export const paymentAppConnections = pgTable(
  'payment_app_connections',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    appId: text('app_id').notNull(),
    mode: text('mode').$type<PaymentAppMode>().notNull(),
    /** The credentials as sealed JSON (`FieldCipher`, context `<storeId>:payment-app:<appId>`). */
    credentials: text('credentials').notNull(),
    /** The secret key's last 4 characters, to recognise it. */
    secretHint: text('secret_hint').notNull(),
    /** A public key or client id (not secret), shown as is. */
    publicKey: text('public_key'),
    /** The provider's id of the webhook endpoint registered for the store. */
    webhookId: text('webhook_id'),
    /** The endpoint's signing secret, sealed like the credentials. */
    webhookSecret: text('webhook_secret'),
    status: text('status').$type<PaymentConnectionStatus>().notNull().default('connected'),
    /** Why the last check failed (`invalid`, `unreachable`), when it did. */
    problem: text('problem'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    connectedBy: uuid('connected_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('payment_app_connections_app_unique').on(table.storeId, table.appId),
    check('payment_app_connections_mode_check', sql`${table.mode} in ('test', 'live')`),
    check('payment_app_connections_status_check', sql`${table.status} in ('connected', 'error')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
