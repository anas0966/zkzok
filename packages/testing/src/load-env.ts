/**
 * Vitest setup for tests that use the local services: loads the repository's `.env`
 * (created by `pnpm dev:up`) when present. CI sets the variables itself. Use it as
 * `setupFiles: ['@zkzok/testing/load-env']`.
 * @module testing
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const file = join(import.meta.dirname, '..', '..', '..', '.env');
if (existsSync(file)) process.loadEnvFile(file);
