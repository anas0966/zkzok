/**
 * Row-level security policies shared by every tenant table (ADR-0014), so no policy is
 * written by hand twice.
 * @module db
 */
import { sql, type SQL } from 'drizzle-orm';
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
  secretHash: sql`nullif(current_setting('app.secret_hash', true), '')`,
  publicStore: sql`nullif(current_setting('app.public_store_id', true), '')::uuid`,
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

/**
 * A read-only policy letting the members of an account read its rows before choosing it, so
 * a person's accounts or stores come back in one query (P2-01): rows whose account the
 * person in `app.user_id` belongs to. Membership is checked by the SQL function
 * `app_is_account_member` (accounts module, migration 0014), which reads memberships under
 * their own policies. Writes still need the table's account or store policy.
 *
 * @param accountColumn - The table's `account_id` column (or `accounts.id`).
 * @returns The policies, for the table's extra config.
 * @see createUserReadPolicies - the memberships themselves.
 */
export function createMemberReadPolicies(accountColumn: PgColumn): PgPolicy[] {
  return [
    pgPolicy('tenant_member_read', {
      for: 'select',
      using: sql`app_is_account_member(${accountColumn})`,
    }),
  ];
}

/**
 * A read-only policy for rows reached by a secret before any membership exists (e.g. an
 * invitation opened from its emailed link): rows whose stored SHA-256 equals
 * `app.secret_hash`. Only someone holding the secret can produce the hash, so no other row
 * of any tenant becomes readable. Use alongside `createAccountScopedPolicies`.
 *
 * @param secretHashColumn - The table's column holding the secret's SHA-256 (hex).
 * @returns The policies, for the table's extra config.
 * @see runInTenantContext - sets `app.secret_hash`.
 */
export function createSecretReadPolicies(secretHashColumn: PgColumn): PgPolicy[] {
  return [
    pgPolicy('tenant_secret_read', {
      for: 'select',
      using: sql`${secretHashColumn} = ${TENANT_SETTINGS.secretHash}`,
    }),
  ];
}

/**
 * Policies for a log owned by an account that nobody may change: rows can be read and added
 * within the account (`app.account_id`), never updated or deleted (no policy allows it).
 * Pair it with a migration revoking UPDATE and DELETE from the app role, and FORCE RLS.
 *
 * @param accountColumn - The table's `account_id` column.
 * @returns The policies, for the table's extra config.
 * @see createAccountScopedPolicies - the read-write variant.
 */
export function createAppendOnlyPolicies(accountColumn: PgColumn): PgPolicy[] {
  const condition = sql`${accountColumn} = ${TENANT_SETTINGS.account}`;
  return [
    pgPolicy('tenant_account_read', { for: 'select', using: condition }),
    pgPolicy('tenant_account_append', { for: 'insert', withCheck: condition }),
  ];
}

/**
 * The online store's read policy (P3-03): in the public context (`runInPublicStoreContext`),
 * rows of that store that meet `visible` (published, ready…) can be read. Nothing else is
 * opened: no write, no other store, and a table without this policy shows no row there at
 * all. A child table passes an `exists` on its parent, which the parent's own policy governs.
 *
 * @param storeColumn - The table's `store_id` column (or `stores.id`).
 * @param visible - What makes a row public, e.g. `status = 'active'`.
 * @param name - The policy's name; another module's second policy on a table needs its own.
 * @returns The policy; `.link(table)` it to define it on another module's table.
 * @see runInPublicStoreContext - sets `app.public_store_id`.
 * @see createPublicReadPolicies - the same, for a table's extra config.
 */
export function createPublicReadPolicy(
  storeColumn: PgColumn,
  visible: SQL,
  name = 'public_store_read',
): PgPolicy {
  return pgPolicy(name, {
    for: 'select',
    using: sql`${storeColumn} = ${TENANT_SETTINGS.publicStore} and (${visible})`,
  });
}

/**
 * The online store's read policy, for a table's extra config (P3-03).
 *
 * @param storeColumn - The table's `store_id` column (or `stores.id`).
 * @param visible - What makes a row public.
 * @returns The policies.
 * @see createPublicReadPolicy - the policy itself.
 */
export function createPublicReadPolicies(storeColumn: PgColumn, visible: SQL): PgPolicy[] {
  return [createPublicReadPolicy(storeColumn, visible)];
}
