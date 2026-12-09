/**
 * Tables of the permissions module (P1-05): an account's roles, and which role a member
 * holds in each store. The owner is not a row here: ownership comes from the account
 * membership and always has every permission.
 * @module permissions
 */
import { createAccountScopedPolicies } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { accounts } from '../accounts/index.ts';
import { stores } from '../stores/index.ts';
import type { PermissionSet, RoleLimits, RoleTemplate } from './catalog.ts';

/** A role in an account: from a template (editable) or custom. */
export const roles = pgTable(
  'roles',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The template it started from; `null` for a custom role. */
    template: text('template').$type<RoleTemplate>(),
    permissions: jsonb('permissions').$type<PermissionSet>().notNull(),
    limits: jsonb('limits').$type<RoleLimits>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('roles_account_name_unique').on(table.accountId, sql`lower(${table.name})`),
    uniqueIndex('roles_account_template_unique').on(table.accountId, table.template),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();

/** A member's role in one store; at most one per member and store. */
export const storeRoleAssignments = pgTable(
  'store_role_assignments',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    storeId: uuid('store_id')
      .notNull()
      .references(() => stores.id, { onDelete: 'cascade' }),
    /** A user of the identity module (no cross-module foreign key). */
    userId: uuid('user_id').notNull(),
    /** A role still assigned cannot be deleted. */
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('store_role_assignments_store_user_unique').on(table.storeId, table.userId),
    index('store_role_assignments_user_id_idx').on(table.userId),
    index('store_role_assignments_role_id_idx').on(table.roleId),
    ...createAccountScopedPolicies(table.accountId),
  ],
).enableRLS();
