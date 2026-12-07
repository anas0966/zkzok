// Vitest global setup: applies every migration to the development database (the one the API
// tests and the end-to-end servers use), once.
import { migrateDatabaseForTests } from '@zkzok/db/testing';

/**
 * Migrates the development database before the API tests run.
 *
 * @returns Resolves when the schema is up to date.
 */
export default async function migrateDevelopmentDatabase(): Promise<void> {
  await migrateDatabaseForTests('development');
}
