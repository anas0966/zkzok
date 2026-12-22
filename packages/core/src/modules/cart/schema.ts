/**
 * Tables of the cart (P4-04): a shopper's cart in a store, found by its token's fingerprint,
 * and its lines (a variant and a quantity; prices are never kept, P4-04 §model).
 * @module cart
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';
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
