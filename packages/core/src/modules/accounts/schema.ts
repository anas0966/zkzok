/**
 * Tables of the accounts module. P1-01 anchored tenant isolation; P1-04 adds membership so a
 * person can own an account; P1-06 adds members who joined by invitation.
 * @module accounts
 */
import {
  createAccountScopedPolicies,
  createMemberReadPolicies,
  createUserReadPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { boolean, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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
  // Members also read their accounts' rows without choosing one (P2-01, one query per list).
  (table) => [...createAccountScopedPolicies(table.id), ...createMemberReadPolicies(table.id)],
).enableRLS();

/**
 * A person's standing in the account: `owner` holds every permission; a `member` holds only
 * the roles assigned per store (P1-05).
 */
export const ACCOUNT_ROLES = ['owner', 'member'] as const;

/** A role on the account. */
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/**
 * A person's membership in an account. Readable by the account (team lists) and by the
 * person themself (to find their accounts before one is chosen); written only within the
 * account's context.
 */
export const accountMembers = pgTable(
  'account_members',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** A user of the identity module; no foreign key across modules (ADR-0014). */
    userId: uuid('user_id').notNull(),
    role: text('role').$type<AccountRole>().notNull(),
    /** Set by the invitation (screen 10): no store access until the person turns two-factor on. */
    twoFactorRequired: boolean('two_factor_required').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('account_members_account_user_unique').on(table.accountId, table.userId),
    index('account_members_user_id_idx').on(table.userId),
    ...createAccountScopedPolicies(table.accountId),
    ...createUserReadPolicies(table.userId),
  ],
).enableRLS();
