/**
 * Runs the storefront Worker locally (P3-03): `wrangler dev` on workerd, given the API's
 * token from the repository's `.env` as a secret variable. Only that value reaches the
 * Worker; the rest of `.env` (database passwords…) does not.
 * @module storefront
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { STOREFRONT_FOLDER, WRANGLER_ENV } from './wrangler.ts';

const ENV_FILE = join(STOREFRONT_FOLDER, '..', '..', '.env');
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
const token = process.env['STOREFRONT_API_TOKEN'] ?? '';
if (token.length === 0) {
  console.warn('STOREFRONT_API_TOKEN is not set: store pages will answer 503 until it is.');
}

const wrangler = spawn(
  'pnpm',
  ['exec', 'wrangler', 'dev', ...(token ? ['--var', `STOREFRONT_API_TOKEN:${token}`] : [])],
  { cwd: STOREFRONT_FOLDER, env: WRANGLER_ENV, stdio: 'inherit' },
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => wrangler.kill(signal));
}
wrangler.once('exit', (code) => process.exit(code ?? 0));
