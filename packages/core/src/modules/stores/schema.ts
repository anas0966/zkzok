/**
 * Tables of the stores module. P1-01 keeps the minimum; P1-04 adds languages, currencies,
 * markets and the plan.
 * @module stores
 */
import { createAccountScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';

/** A store: the isolation unit for commercial data; owned by one account (ADR-0014). */
export const stores = pgTable(
  'stores',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    subdomain: text('subdomain').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('stores_account_id_idx').on(table.accountId),
    uniqueIndex('stores_subdomain_unique').on(table.subdomain),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();
