/**
 * Row-level security policies shared by every tenant table (ADR-0014), so no policy is
 * written by hand twice.
 * @module db
 */
import { sql } from 'drizzle-orm';
import { pgPolicy, type PgColumn, type PgPolicy } from 'drizzle-orm/pg-core';

/**
 * The tenant settings as fixed SQL, one per setting (policy DDL cannot take parameters, and
 * building SQL from strings is what Semgrep rightly forbids). An unset setting is NULL, which
 * matches no row: a missing context returns nothing, never everything.
 */
const TENANT_SETTINGS = {
  account: sql`nullif(current_setting('app.account_id', true), '')::uuid`,
  store: sql`nullif(current_setting('app.store_id', true), '')::uuid`,
  user: sql`nullif(current_setting('app.user_id', true), '')::uuid`,
} as const;

/**
 * Policies for a table owned by an account: rows are visible and writable only when the
 * column equals `app.account_id` (reads use USING, writes WITH CHECK). Enable RLS on the
 * table too, and FORCE it in a migration (ADR-0014).
 *
 * @param accountColumn - The table's `account_id` column (or `accounts.id`).
 * @returns The policies, for the table's extra config.
 * @see runInTenantContext - sets `app.account_id`.
 */
export function createAccountScopedPolicies(accountColumn: PgColumn): PgPolicy[] {
  const condition = sql`${accountColumn} = ${TENANT_SETTINGS.account}`;
  return [
    pgPolicy('tenant_account_isolation', { for: 'all', using: condition, withCheck: condition }),
  ];
}

/**
 * Policies for a table owned by a store: rows are visible and writable only when the column
 * equals `app.store_id`.
 *
 * @param storeColumn - The table's `store_id` column.
 * @returns The policies, for the table's extra config.
 * @see runInTenantContext - sets `app.store_id`.
 */
export function createStoreScopedPolicies(storeColumn: PgColumn): PgPolicy[] {
  const condition = sql`${storeColumn} = ${TENANT_SETTINGS.store}`;
  return [
    pgPolicy('tenant_store_isolation', { for: 'all', using: condition, withCheck: condition }),
  ];
}

/**
 * A read-only policy letting a person see their own rows (e.g. their memberships) before any
 * account is chosen: rows whose column equals `app.user_id`. Writes still need the table's
 * account or store policy. Use alongside `createAccountScopedPolicies`.
 *
 * @param userColumn - The table's `user_id` column.
 * @returns The policies, for the table's extra config.
 * @see runInTenantContext - sets `app.user_id`.
 */
export function createUserReadPolicies(userColumn: PgColumn): PgPolicy[] {
  return [
    pgPolicy('tenant_user_self_read', {
      for: 'select',
      using: sql`${userColumn} = ${TENANT_SETTINGS.user}`,
    }),
  ];
}
