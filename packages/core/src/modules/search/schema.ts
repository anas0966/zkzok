/**
 * The search module's tables (P5-11, ADR-0034): the products whose search document changed,
 * noted by the database's triggers (migration 0094) and drained by the worker's indexer.
 * Like the storefront's outbox, only the owner reads or clears it, through definer functions.
 * @module search
 */
import { bigserial, index, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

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
