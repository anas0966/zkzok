/**
 * The search module's tables (P5-11, ADR-0034): the products whose search document changed,
 * noted by the database's triggers (migration 0094) and drained by the worker's indexer.
 * Like the storefront's outbox, only the owner reads or clears it, through definer functions.
 * And each store's synonym groups (screen 97b), read and written only in the store's context.
 * @module search
 */
import { createStoreScopedPolicies } from '@zkzok/db';
import { bigserial, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stores } from '../stores/index.ts';

/** A product whose search document must be built again (or removed). */
export const searchChanges = pgTable(
  'search_changes',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    storeId: uuid('store_id').notNull(),
    productId: uuid('product_id').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('search_changes_product_idx').on(table.storeId, table.productId, table.id)],
).enableRLS();

/** Words that find each other in one store's search (screen 97b): two to twenty, as typed. */
export const storeSearchSynonyms = pgTable(
  'store_search_synonyms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'restrict' }),
    words: text('words').array().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('store_search_synonyms_store_idx').on(table.storeId, table.updatedAt),
    ...createStoreScopedPolicies(table.storeId),
  ],
).enableRLS();
