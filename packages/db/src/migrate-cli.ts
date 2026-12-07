/**
 * `pnpm --filter @zkzok/db db:migrate`: applies `packages/db/migrations` as the owner role.
 * @module db
 */
import { join } from 'node:path';
import { readDatabaseConfig } from './config.ts';
import { runMigrations } from './migrate.ts';

const { DATABASE_OWNER_URL } = readDatabaseConfig(process.env);
await runMigrations(DATABASE_OWNER_URL, join(import.meta.dirname, '..', 'migrations'));
console.warn('✓ Migrations applied.');
