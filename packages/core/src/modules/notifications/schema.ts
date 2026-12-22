/**
 * The notifications' send log (P4-02b): one row per attempt on a channel, with the recipient
 * masked and hashed, never the message. The store's people read their store's rows; only
 * `record_notification_send` (migration 0048) writes them.
 * @module notifications
 */
import { sql } from 'drizzle-orm';
import {
  bigserial,
  check,
  index,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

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
