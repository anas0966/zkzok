/**
 * Tables of the cart (P4-04): a shopper's cart in a store, found by its token's fingerprint,
 * and its lines (a variant and a quantity; prices are never kept, P4-04 §model).
 * @module cart
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';

/** A shopper's cart. */
export const carts = pgTable(
  'carts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** SHA-256 of the cart token, in hex; the token itself lives only in the shopper's cookie. */
    tokenHash: text('token_hash').notNull().unique(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** 30 days after the last change; an expired cart is never read. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [
    index('carts_store_expires_idx').on(table.storeId, table.expiresAt),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A line of a cart: a variant and how many. */
export const cartLines = pgTable(
  'cart_lines',
  {
    cartId: uuid('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    /** A variant of the catalog (no cross-module foreign key; read through its index). */
    variantId: uuid('variant_id').notNull(),
    quantity: integer('quantity').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.cartId, table.variantId] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/**
 * A checkout a shopper started (P4-10; screen 63): the contact they typed at the checkout,
 * with what their cart held then, and what became of it (a reminder, an order). Kept when
 * the cart goes (an order deletes it), so the list and the recovery stay.
 */
export const cartCheckouts = pgTable(
  'cart_checkouts',
  {
    id: uuid('id').primaryKey(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** The store's checkout number, shown C-1001. */
    number: integer('number').notNull(),
    /** The cart, while it lives. */
    cartId: uuid('cart_id')
      .unique()
      .references(() => carts.id, { onDelete: 'set null' }),
    email: text('email'),
    phone: text('phone'),
    firstName: text('first_name').notNull().default(''),
    lastName: text('last_name').notNull().default(''),
    locale: text('locale').$type<'ar' | 'en'>().notNull().default('ar'),
    /** The shopper's market, to price the cart again for the reminder. */
    market: text('market'),
    /** What the cart held when the contact was last saved. */
    currency: text('currency').notNull(),
    subtotal: integer('subtotal').notNull(),
    itemCount: integer('item_count').notNull(),
    /** SHA-256 of the recovery link's token (derived from the id with the server's key). */
    recoveryTokenHash: text('recovery_token_hash').notNull().unique(),
    contactUpdatedAt: timestamp('contact_updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    reminderSentAt: timestamp('reminder_sent_at', { withTimezone: true }),
    /** The channel the reminder reached: `email`, `whatsapp`, `sms`. */
    reminderChannel: text('reminder_channel'),
    /** When the reminder's link first brought the cart back (screen 63: "opened, no order"). */
    openedAt: timestamp('opened_at', { withTimezone: true }),
    orderId: uuid('order_id'),
    orderNumber: integer('order_number'),
    /** The order's total, in the checkout's currency (minor units). */
    orderTotal: integer('order_total'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }),
    /** Ordered after its reminder. */
    recovered: boolean('recovered').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('cart_checkouts_store_number_key').on(table.storeId, table.number),
    index('cart_checkouts_store_created_idx').on(table.storeId, table.createdAt),
    check('cart_checkouts_contact', sql`${table.email} is not null or ${table.phone} is not null`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A shopper's "no more cart reminders" in a store, by their email's or phone's hash. */
export const cartReminderOptOuts = pgTable(
  'cart_reminder_opt_outs',
  {
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    contactHash: text('contact_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.storeId, table.contactHash] }),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();

/** A store's cart recovery (P4-10): on or off, the delay, and the last checkout number. */
export const storeCartRecovery = pgTable(
  'store_cart_recovery',
  {
    storeId: uuid('store_id')
      .primaryKey()
      .references(() => stores.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    /** Hours after the contact's last change before the reminder: 1, 6 or 24. */
    delayHours: integer('delay_hours').notNull().default(1),
    lastCheckoutNumber: integer('last_checkout_number').notNull().default(1000),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('store_cart_recovery_delay', sql`${table.delayHours} in (1, 6, 24)`),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
