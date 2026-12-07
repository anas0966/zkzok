// Vitest global setup: applies every migration to zkzok_test as the owner role, once.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readDatabaseConfig, runMigrations } from '@zkzok/db';

/**
 * Migrates the test database before the core tests run.
 *
 * @returns Resolves when the schema is up to date.
 */
export default async function migrateTestDatabase(): Promise<void> {
  const file = join(import.meta.dirname, '..', '..', '..', '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  const { DATABASE_OWNER_URL } = readDatabaseConfig({
    DATABASE_URL: process.env['TEST_DATABASE_URL'],
    DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
  });
  await runMigrations(
    DATABASE_OWNER_URL,
    join(import.meta.dirname, '..', '..', 'db', 'migrations'),
  );
}
