/**
 * Customers' tables (P4-08): a store's customers, keyed by phone (the owner's decision), with
 * the totals of their orders kept by the orders module (so neither module reads the other's
 * tables); their addresses (one default); and the team's notes. All under the store's forced
 * row-level security.
 * @module customers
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
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';
import type { CustomerAddress } from './rules.ts';

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull().default(''),
    /** E.164; the store's key for a customer. None for one who signed in by email only. */
    phone: text('phone'),
    email: text('email'),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    locale: text('locale').$type<'ar' | 'en'>(),
    /** Orders not cancelled. Kept by the orders module. */
    ordersCount: integer('orders_count').notNull().default(0),
    /** What those orders came to, less refunds, in the store's currency. */
    totalSpent: bigint('total_spent', { mode: 'number' }).notNull().default(0),
    lastOrderAt: timestamp('last_order_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('customers_store_phone_unique').on(table.storeId, table.phone),
    index('customers_store_created_idx').on(table.storeId, table.createdAt),
    check(
      'customers_locale_check',
      sql`${table.locale} is null or ${table.locale} in ('ar', 'en')`,
    ),
    check('customers_orders_count_check', sql`${table.ordersCount} >= 0`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * The columns every row of a customer carries: its customer (deleted with them) and its store
 * (under whose row-level security it lives).
 *
 * @returns The two columns, for a table's definition.
 */
function createCustomerRowColumns() {
  return {
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
  };
}

export const customerAddresses = pgTable(
  'customer_addresses',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createCustomerRowColumns(),
    /** "Home", "Office"… */
    label: text('label'),
    address: jsonb('address').$type<CustomerAddress>().notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('customer_addresses_customer_idx').on(table.customerId),
    uniqueIndex('customer_addresses_one_default')
      .on(table.customerId)
      .where(sql`${table.isDefault}`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

export const customerNotes = pgTable(
  'customer_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ...createCustomerRowColumns(),
    body: text('body').notNull(),
    authorUserId: uuid('author_user_id'),
    authorName: text('author_name'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    index('customer_notes_customer_idx').on(table.customerId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A shopper's one-time sign-in code (P4-08c): one per store and contact (an email or a phone,
 * kept only as a hash), with its own hash, tries and life.
 */
export const customerSignInCodes = pgTable(
  'customer_sign_in_codes',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** SHA-256 of the normalized email or phone. */
    contactHash: text('contact_hash').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.contactHash] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A shopper's signed-in session (P4-08c): the token lives only in the shopper's cookie, the
 * server keeps its SHA-256.
 */
export const customerSessions = pgTable(
  'customer_sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    ...createCustomerRowColumns(),
    /** "Keep me signed in": a lasting cookie, else one for the browser's session. */
    persistent: boolean('persistent').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('customer_sessions_customer_idx').on(table.customerId),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
