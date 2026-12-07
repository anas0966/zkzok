/**
 * Test helpers that prove tenant isolation (ADR-0014). Framework-free: they throw on failure.
 * Import from `@zkzok/db/testing` in tests only.
 * @module db
 */
import { sql } from 'drizzle-orm';
import type { DatabaseClient } from '../client.ts';
import {
  runInTenantContext,
  type TenantContext,
  type TenantTransaction,
} from '../tenant-context.ts';

/** A table that a tenant column should protect but does not, and why. */
export interface UnprotectedTable {
  /** Table name in `public`. */
  readonly table: string;
  /** What is missing. */
  readonly missing: readonly ('row level security' | 'force' | 'policy')[];
}

/**
 * Lists tables in `public` with an `account_id` or `store_id` column (and `accounts`) that
 * lack row-level security, FORCE, or a policy. An empty list means every tenant table is
 * protected; a new unprotected table makes this non-empty.
 *
 * @param client - A client to the migrated database.
 * @returns The unprotected tables, sorted.
 */
export async function findUnprotectedTables(client: DatabaseClient): Promise<UnprotectedTable[]> {
  const rows = await client.db.execute<{
    table: string;
    rls: boolean;
    force: boolean;
    policies: number;
  }>(sql`
    select c.relname as table, c.relrowsecurity as rls, c.relforcerowsecurity as force,
           (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)::int as policies
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind = 'r'
      and (c.relname = 'accounts' or exists (
        select 1 from information_schema.columns col
        where col.table_schema = 'public' and col.table_name = c.relname
          and col.column_name in ('account_id', 'store_id')))
    order by c.relname`);
  return rows
    .map((row) => ({
      table: row.table,
      missing: [
        ...(row.rls ? [] : (['row level security'] as const)),
        ...(row.force ? [] : (['force'] as const)),
        ...(row.policies > 0 ? [] : (['policy'] as const)),
      ],
    }))
    .filter((row) => row.missing.length > 0);
}

/** How `assertTenantIsolation` reads and writes the table under test. */
export interface IsolationProbe {
  /** Inserts one row owned by the given tenant. */
  readonly insertRow: (tx: TenantTransaction, tenant: TenantContext) => Promise<void>;
  /** Counts the rows visible in the current context. */
  readonly countRows: (tx: TenantTransaction) => Promise<number>;
  /** Updates every visible row; returns how many changed. */
  readonly updateRows: (tx: TenantTransaction) => Promise<number>;
  /** Deletes every visible row; returns how many were deleted. */
  readonly deleteRows: (tx: TenantTransaction) => Promise<number>;
}

/**
 * Proves that tenant B can neither read, change, delete nor create tenant A's rows, and that
 * no context sees nothing. Tenant A's row is written first.
 *
 * @param client - A client connected as the app role.
 * @param tenants - Two different tenants.
 * @param probe - How to touch the table.
 * @returns Resolves when every check holds.
 * @throws Error describing the first leak found.
 * @see runInTenantContext - the contexts used.
 */
export async function assertTenantIsolation(
  client: DatabaseClient,
  tenants: { readonly a: TenantContext; readonly b: TenantContext },
  probe: IsolationProbe,
): Promise<void> {
  await runInTenantContext(client, tenants.a, (tx) => probe.insertRow(tx, tenants.a));
  const ownCount = await runInTenantContext(client, tenants.a, probe.countRows);
  if (ownCount < 1)
    throw new Error('Tenant A cannot see its own row; the probe or policy is wrong.');
  const checks: [string, () => Promise<number>][] = [
    ['B reads A', () => runInTenantContext(client, tenants.b, probe.countRows)],
    ['B updates A', () => runInTenantContext(client, tenants.b, probe.updateRows)],
    ['B deletes A', () => runInTenantContext(client, tenants.b, probe.deleteRows)],
    ['no context reads A', () => runInTenantContext(client, {}, probe.countRows)],
  ];
  for (const [name, check] of checks) {
    const leaked = await check();
    if (leaked !== 0)
      throw new Error(`Tenant isolation broken: ${name} touched ${String(leaked)} row(s).`);
  }
  const forged = await runInTenantContext(client, tenants.b, (tx) =>
    probe.insertRow(tx, tenants.a),
  ).then(
    () => true,
    () => false,
  );
  if (forged) throw new Error('Tenant isolation broken: B inserted a row owned by A.');
}
