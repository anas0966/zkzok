/**
 * The notifications' send log (P4-02b): one row per attempt on a channel, with the recipient
 * masked and hashed, never the message. The store's people read their store's rows; only
 * `record_notification_send` (migration 0048) writes them.
 * @module notifications
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { MessageTexts } from './messages.ts';

/** One attempt to send a notification on one channel. */
export const notificationSends = pgTable(
  'notification_sends',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id').notNull(),
    /** `NOTIFICATION_PURPOSES`, e.g. `codConfirmation`. */
    purpose: text('purpose').notNull(),
    /** `whatsapp`, `sms` or `email`. */
    channel: text('channel').notNull(),
    /** SHA-256 of the address (`hashNotificationRecipient`), for the limits. */
    recipientHash: text('recipient_hash').notNull(),
    /** E.g. `+962•••••4567`, for people reading the log. */
    recipientMask: text('recipient_mask').notNull(),
    /** `sent`, `failed`, or `limited` (refused before sending). */
    status: text('status').notNull(),
    providerMessageId: text('provider_message_id'),
    /** A short code (`whatsapp_131026`), never personal data. */
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('notification_sends_recipient_idx').on(
      table.storeId,
      table.recipientHash,
      table.purpose,
      table.createdAt,
    ),
    check('notification_sends_status', sql`${table.status} in ('sent', 'failed', 'limited')`),
    pgPolicy('tenant_store_read', {
      for: 'select',
      using: sql`${table.storeId} = nullif(current_setting('app.store_id', true), '')::uuid`,
    }),
  ],
).enableRLS();

/**
 * A store's choices for one customer message (P4-09; screen 47): its channels, and its texts
 * per language where the merchant wrote them. No row keeps the platform's defaults.
 */
export const storeMessageSettings = pgTable(
  'store_message_settings',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** `CUSTOMER_MESSAGES`. */
    message: text('message').notNull(),
    emailEnabled: boolean('email_enabled').notNull(),
    whatsappEnabled: boolean('whatsapp_enabled').notNull(),
    /** The merchant's texts by language (`{ ar: { subject, heading, body } }`). */
    texts: jsonb('texts').$type<Partial<Record<'ar' | 'en', MessageTexts>>>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.message] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A member's choice of a store's alert for themselves (P4-09): a row only to stop one. */
export const memberAlertPreferences = pgTable(
  'member_alert_preferences',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** A user of the identity module (no cross-module foreign key). */
    userId: uuid('user_id').notNull(),
    /** `STAFF_ALERTS`. */
    alert: text('alert').notNull(),
    enabled: boolean('enabled').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.userId, table.alert] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * Each message sent for an event to a recipient (P4-09), taken before sending: a worker that
 * handles the event again finds it taken and sends nothing (at most once).
 */
export const messageDeliveries = pgTable(
  'message_deliveries',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** The outbox event. */
    eventId: bigint('event_id', { mode: 'number' }).notNull(),
    /** `CUSTOMER_MESSAGES` or `STAFF_ALERTS`. */
    message: text('message').notNull(),
    /** SHA-256 of the recipient (`hashNotificationRecipient`). */
    recipientHash: text('recipient_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.message, table.recipientHash] }),
    index('message_deliveries_store_idx').on(table.storeId, table.createdAt),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
