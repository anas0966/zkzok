/**
 * The tenant of a database transaction (ADR-0014). Row-level security policies read these
 * settings, so a query that forgets its tenant condition still sees only its tenant's rows.
 * @module db
 */
import { sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { z } from 'zod';
import type { DatabaseClient } from './client.ts';

/** Who and where a transaction runs for. Absent values mean "none": policies then match nothing. */
export interface TenantContext {
  /** The signed-in user. */
  readonly userId?: string;
  /** The account whose shared data (team, billing, stores) is visible. */
  readonly accountId?: string;
  /** The store whose data is visible. */
  readonly storeId?: string;
}

/** A transaction opened by `runInTenantContext` (Drizzle's own transaction type). */
export type TenantTransaction = Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0];

/** Ids are UUIDs; anything else is refused before it reaches SQL. */
const TENANT_CONTEXT = z.object({
  userId: z.uuid().optional(),
  accountId: z.uuid().optional(),
  storeId: z.uuid().optional(),
});

/**
 * Runs work in one transaction whose tenant settings (`app.user_id`, `app.account_id`,
 * `app.store_id`) are local to that transaction, so they never leak to another request on
 * the same pooled connection. Everything is rolled back when the work fails.
 *
 * @param client - The database client (app role).
 * @param context - User, account and store ids (UUIDs).
 * @param work - The queries to run.
 * @returns What the work returns.
 * @throws Error naming the field when an id is not a UUID, or whatever the work throws.
 * @see createAccountScopedPolicies - policies that read `app.account_id`.
 * @see createStoreScopedPolicies - policies that read `app.store_id`.
 */
export async function runInTenantContext<T>(
  client: DatabaseClient,
  context: TenantContext,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const parsed = TENANT_CONTEXT.safeParse(context);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => String(issue.path[0])).join(', ');
    throw new Error(`Invalid tenant context: ${fields} must be a UUID.`);
  }
  const { userId = '', accountId = '', storeId = '' } = parsed.data;
  return client.db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${userId}, true), set_config('app.account_id', ${accountId}, true), set_config('app.store_id', ${storeId}, true)`,
    );
    return work(tx);
  });
}
