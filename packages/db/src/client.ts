/**
 * PostgreSQL connections with Drizzle over postgres.js.
 * Apps connect as `zkzok_app` (no BYPASSRLS); only migrations use `zkzok_owner` (P0-08).
 * @module db
 */
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

/** A Drizzle database and the connection pool behind it. */
export interface DatabaseClient {
  /** Drizzle query builder; use `db.execute(sql\`…\`)` for explicit SQL. */
  readonly db: PostgresJsDatabase;
  /** The underlying pool, kept for closing. */
  readonly pool: postgres.Sql;
}

/** Options of `createDatabaseClient`. */
export interface DatabaseClientOptions {
  /** Shown in `pg_stat_activity`, e.g. `api`. */
  readonly applicationName?: string;
  /** Maximum pooled connections (default 10). */
  readonly maxConnections?: number;
  /** Give up connecting after this many seconds (default 5). */
  readonly connectTimeoutSeconds?: number;
}

/**
 * Opens a connection pool and wraps it in Drizzle. Connections open lazily on first query.
 *
 * @param url - `postgres://` URL (the app role's for apps).
 * @param options - Name, pool size and connect timeout.
 * @returns The client.
 * @see closeDatabaseClient - closes it.
 */
export function createDatabaseClient(
  url: string,
  options: DatabaseClientOptions = {},
): DatabaseClient {
  // postgres.js returns a function that runs SQL and owns the pool.
  const runSql = postgres(url, {
    max: options.maxConnections ?? 10,
    connect_timeout: options.connectTimeoutSeconds ?? 5,
    connection: { application_name: options.applicationName ?? 'zkzok' },
    onnotice: () => undefined,
  });
  return { db: drizzle(runSql), pool: runSql };
}

/**
 * Closes the pool, waiting up to 5 seconds for running queries.
 *
 * @param client - The client to close.
 * @returns Resolves when closed.
 */
export async function closeDatabaseClient(client: DatabaseClient): Promise<void> {
  await client.pool.end({ timeout: 5 });
}

/**
 * Runs `SELECT 1` to prove the database answers. Callers add their own timeout.
 *
 * @param client - The client.
 * @returns Resolves when the database answered.
 * @throws Error when the database cannot be reached or refuses the query.
 */
export async function checkDatabaseConnection(client: DatabaseClient): Promise<void> {
  await client.db.execute(sql`SELECT 1`);
}
