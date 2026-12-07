/**
 * Vitest global setup helper: brings a database up to date before a package's tests run.
 * @module db
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readDatabaseConfig } from '../config.ts';
import { runMigrations } from '../migrate.ts';

/** Which database the tests of a package use: the test one, or the development one. */
export type TestDatabaseTarget = 'test' | 'development';

/**
 * Loads the repository `.env` when present, then applies every migration as the owner role.
 * Core uses `zkzok_test`; the API (and the end-to-end servers) use the development database,
 * so two packages never migrate the same database at the same time.
 *
 * @param target - `test` reads `TEST_DATABASE_*`, `development` reads `DATABASE_*`.
 * @returns Resolves when the schema is up to date.
 * @throws ConfigError when the URLs are missing or invalid.
 * @see runMigrations - the migrator.
 */
export async function migrateDatabaseForTests(target: TestDatabaseTarget): Promise<void> {
  const file = join(import.meta.dirname, '..', '..', '..', '..', '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  const prefix = target === 'test' ? 'TEST_' : '';
  const { DATABASE_OWNER_URL } = readDatabaseConfig({
    DATABASE_URL: process.env[`${prefix}DATABASE_URL`],
    DATABASE_OWNER_URL: process.env[`${prefix}DATABASE_OWNER_URL`],
  });
  await runMigrations(DATABASE_OWNER_URL, join(import.meta.dirname, '..', '..', 'migrations'));
}
