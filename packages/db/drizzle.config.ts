/**
 * drizzle-kit: generates SQL migrations from `src/schema` into `migrations/`.
 * Migrations run as the owner role (`DATABASE_OWNER_URL`).
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  dbCredentials: { url: process.env['DATABASE_OWNER_URL'] ?? '' },
});
