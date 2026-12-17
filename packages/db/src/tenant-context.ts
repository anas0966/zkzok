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
  /**
   * SHA-256 (hex) of a secret the caller holds, e.g. an invitation link's token: rows whose
   * stored hash matches become readable before any membership exists.
   */
  readonly secretHash?: string;
}

/** A transaction opened by `runInTenantContext` (Drizzle's own transaction type). */
export type TenantTransaction = Parameters<Parameters<PostgresJsDatabase['transaction']>[0]>[0];

/** Ids are UUIDs; anything else is refused before it reaches SQL. */
const TENANT_CONTEXT = z.object({
  userId: z.uuid().optional(),
  accountId: z.uuid().optional(),
  storeId: z.uuid().optional(),
  secretHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
});

/**
 * Runs work in one transaction whose tenant settings (`app.user_id`, `app.account_id`,
 * `app.store_id`, `app.secret_hash`) are local to that transaction, so they never leak to another request on
 * the same pooled connection. Everything is rolled back when the work fails.
 *
 * @param client - The database client (app role).
 * @param context - User, account and store ids (UUIDs), and a secret's hash.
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
    throw new Error(`Invalid tenant context: ${fields} must be a UUID (or a SHA-256 hex).`);
  }
  const { userId = '', accountId = '', storeId = '', secretHash = '' } = parsed.data;
  return client.db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.user_id', ${userId}, true), set_config('app.account_id', ${accountId}, true), set_config('app.store_id', ${storeId}, true), set_config('app.secret_hash', ${secretHash}, true)`,
    );
    return work(tx);
  });
}

/**
 * Runs several services in one transaction, so their writes commit or roll back together
 * (e.g. accepting an invitation adds a member and their store roles). Each service still
 * opens its own `runInTenantContext`, which becomes a savepoint inside this transaction.
 *
 * @param client - The database client (app role).
 * @param work - Receives a client bound to the transaction; pass it to the services.
 * @returns What the work returns.
 * @throws Whatever the work throws, after rolling everything back.
 * @see runInTenantContext - what each service opens inside it.
 */
export async function runInTransaction<T>(
  client: DatabaseClient,
  work: (client: DatabaseClient) => Promise<T>,
): Promise<T> {
  return client.db.transaction(async (tx) =>
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- a transaction offers the same query API, and its `transaction()` opens a savepoint.
    work({ ...client, db: tx }),
  );
}

/**
 * Runs public reads of one store (the online store, P3-03): a READ ONLY transaction where
 * only `app.public_store_id` is set. Every ordinary policy needs `app.store_id` or
 * `app.account_id`, so private tables return no rows; only tables with a public read policy
 * show their published rows (ADR-0014, P3-03 update). Nothing can be written.
 *
 * @param client - The database client (app role).
 * @param storeId - The store whose published data is read (UUID).
 * @param work - The queries to run.
 * @returns What the work returns.
 * @throws Error naming `storeId` when it is not a UUID, or whatever the work throws.
 * @see createPublicReadPolicies - the policies that read `app.public_store_id`.
 * @see runInTenantContext - the signed-in counterpart.
 */
export async function runInPublicStoreContext<T>(
  client: DatabaseClient,
  storeId: string,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  if (!z.uuid().safeParse(storeId).success) {
    throw new Error('Invalid public store context: storeId must be a UUID.');
  }
  return client.db.transaction(async (tx) => {
    // First statement of the transaction, so nothing before it could write.
    await tx.execute(sql`set transaction read only`);
    await tx.execute(
      sql`select set_config('app.public_store_id', ${storeId}, true), set_config('app.store_id', '', true), set_config('app.account_id', '', true), set_config('app.user_id', '', true), set_config('app.secret_hash', '', true)`,
    );
    return work(tx);
  });
}
