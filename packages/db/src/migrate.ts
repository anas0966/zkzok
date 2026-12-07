/**
 * Applies Drizzle migrations as the owner role.
 * @module db
 */
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { closeDatabaseClient, createDatabaseClient } from './client.ts';

/**
 * Applies the migrations in a folder that have not run yet, in one transaction each,
 * connected as the owner role (the app role cannot create tables).
 *
 * @param ownerUrl - `postgres://` URL of `zkzok_owner`.
 * @param migrationsFolder - Folder with `meta/_journal.json` and the `.sql` files.
 * @param journalSchema - Schema of the applied-migrations table (default `drizzle`); tests
 *   with their own migrations use another one so they never touch the real journal.
 * @returns Resolves when the database is up to date.
 * @throws Error when a migration fails; earlier ones stay applied.
 * @see createDatabaseClient - the connection used.
 */
export async function runMigrations(
  ownerUrl: string,
  migrationsFolder: string,
  journalSchema = 'drizzle',
): Promise<void> {
  const client = createDatabaseClient(ownerUrl, {
    applicationName: 'migrations',
    maxConnections: 1,
  });
  try {
    await migrate(client.db, { migrationsFolder, migrationsSchema: journalSchema });
  } finally {
    await closeDatabaseClient(client);
  }
}
