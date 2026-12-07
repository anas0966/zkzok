// Vitest global setup: applies every migration to zkzok_test as the owner role, once.
import { migrateDatabaseForTests } from '@zkzok/db/testing';

/**
 * Migrates the test database before the core tests run.
 *
 * @returns Resolves when the schema is up to date.
 */
export default async function migrateTestDatabase(): Promise<void> {
  await migrateDatabaseForTests('test');
}
