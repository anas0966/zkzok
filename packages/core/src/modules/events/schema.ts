/**
 * Tables of the event outbox (P4-02a, ADR-0028). Only their owner reaches them, through the
 * functions of migration 0046: services write events with `record_outbox_event`, the worker
 * claims and finishes deliveries. The policies are in the migration.
 * @module events
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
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

/** A part of the worker that handles events, with the kinds it wants. */
export const outboxConsumers = pgTable('outbox_consumers', {
  name: text('name').primaryKey(),
  kinds: text('kinds').array().notNull(),
  /** Retired consumers get no new deliveries. */
  active: boolean('active').notNull().default(true),
  registeredAt: timestamp('registered_at', { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** An event a service wrote in its own transaction: a store, a kind and a small payload. */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id').notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('outbox_events_created_idx').on(table.createdAt)],
).enableRLS();

/** One event for one consumer: where it stands, and when it is tried next. */
export const outboxDeliveries = pgTable(
  'outbox_deliveries',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    eventId: bigint('event_id', { mode: 'number' })
      .notNull()
      .references(() => outboxEvents.id, { onDelete: 'cascade' }),
    consumer: text('consumer')
      .notNull()
      .references(() => outboxConsumers.name, { onDelete: 'cascade' }),
    /** `pending` (waiting), `running` (claimed until `next_at`), `delivered` or `failed`. */
    status: text('status').notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAt: timestamp('next_at', { withTimezone: true }).notNull().defaultNow(),
    /** The last failure's message: a code or short reason, never personal data. */
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  },
  (table) => [
    unique('outbox_deliveries_event_consumer').on(table.eventId, table.consumer),
    index('outbox_deliveries_due_idx').on(table.consumer, table.status, table.nextAt),
    check(
      'outbox_deliveries_status',
      sql`${table.status} in ('pending', 'running', 'delivered', 'failed')`,
    ),
  ],
).enableRLS();
