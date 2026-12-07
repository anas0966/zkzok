/**
 * drizzle-kit: generates SQL migrations from every module's schema into `migrations/`.
 * Migrations run as the owner role (`DATABASE_OWNER_URL`). Policies come from the schema;
 * FORCE ROW LEVEL SECURITY is a custom migration (ADR-0014).
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: '../core/src/modules/*/schema.ts',
  out: './migrations',
  dbCredentials: { url: process.env['DATABASE_OWNER_URL'] ?? '' },
});
