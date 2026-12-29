/**
 * Tables of the apps module: an app installed in a store, with its plan and the access its
 * owner approved (P5-02; removing an app deletes its row, installing again asks afresh), and a
 * store's connection to an app with the merchant's keys, encrypted (P5-06, ADR-0031, ADR-0032).
 * @module apps
 */
import type { AppMode } from '@zkzok/app-sdk/connections';
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  check,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { AppAccess, AppConnectionStatus } from './catalog.ts';

/** An app installed in a store. */
export const storeApps = pgTable(
  'store_apps',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** The catalog's id (`dhl`). */
    appId: text('app_id').notNull(),
    planId: text('plan_id').notNull(),
    /** What the owner approved, as shown then; the app gets no more until approved again. */
    grantedAccess: jsonb('granted_access').$type<readonly AppAccess[]>().notNull(),
    installedBy: uuid('installed_by').notNull(),
    installedAt: timestamp('installed_at', { withTimezone: true }).notNull().defaultNow(),
    /** When a wider request was last approved (screen 108). */
    accessApprovedAt: timestamp('access_approved_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('store_apps_app_unique').on(table.storeId, table.appId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A store's connection to an app (payments, shipping): the merchant's keys and the webhook's
 * secret, sealed with the field cipher for this store and app; only the secret key's last 4
 * characters and the public key are readable. One per store and app. Payment apps' rows were
 * `payment_app_connections` until ADR-0032.
 */
export const appConnections = pgTable(
  'app_connections',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    appId: text('app_id').notNull(),
    mode: text('mode').$type<AppMode>().notNull(),
    /** The credentials as sealed JSON (`FieldCipher`, context `<storeId>:<kind>-app:<appId>`). */
    credentials: text('credentials').notNull(),
    /** The secret key's last 4 characters, to recognise it. */
    secretHint: text('secret_hint').notNull(),
    /** A public key, client id or account number (not secret), shown as is. */
    publicKey: text('public_key'),
    /** The provider's id of the webhook endpoint registered for the store. */
    webhookId: text('webhook_id'),
    /** The endpoint's signing secret, sealed like the credentials. */
    webhookSecret: text('webhook_secret'),
    status: text('status').$type<AppConnectionStatus>().notNull().default('connected'),
    /** Why the last check failed (`invalid`, `unreachable`), when it did. */
    problem: text('problem'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    /** The last event the provider sent for the store, kept by the app's webhook handler. */
    lastEventType: text('last_event_type'),
    lastEventAt: timestamp('last_event_at', { withTimezone: true }),
    connectedBy: uuid('connected_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('app_connections_app_unique').on(table.storeId, table.appId),
    // A WhatsApp account (its id kept as the webhook's) belongs to one store (P5-10).
    uniqueIndex('app_connections_whatsapp_account_unique')
      .on(table.webhookId)
      .where(sql`${table.appId} = 'whatsapp'`),
    check('app_connections_mode_check', sql`${table.mode} in ('test', 'live')`),
    check('app_connections_status_check', sql`${table.status} in ('connected', 'error')`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * The columns of an app's event handled once (payments' and shipping's webhooks, P5-05,
 * P5-08): the store, the app, the provider's event id and type, and when it came. Built fresh
 * for each kind's events table.
 *
 * @returns The columns.
 */
// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types -- Drizzle infers each column builder's type; written out it would only repeat the columns.
export function createAppEventColumns() {
  return {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: uuid('store_id').notNull(),
    appId: text('app_id').notNull(),
    eventId: text('event_id').notNull(),
    type: text('type').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  };
}
