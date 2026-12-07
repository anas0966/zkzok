/**
 * Tables of the accounts module. P1-01 keeps the minimum that anchors tenant isolation;
 * P1-04 adds the owner, plan and security policy.
 * @module accounts
 */
import { createAccountScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** An account: the billing and team unit that owns stores (ADR-0014). */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => createAccountScopedPolicies(table.id),
).enableRLS();
