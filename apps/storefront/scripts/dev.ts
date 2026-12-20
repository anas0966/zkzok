/**
 * Runs the storefront Worker locally (P3-03): `wrangler dev` on workerd, given the API's
 * token, the page cache's token, the image service's origin and the admin's origin from the
 * repository's `.env`. Only those values reach
 * the Worker; the rest of `.env` (database passwords…) does not.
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

// Product images come from the image service; the page policy allows its origin (P3-04a).
const imageService = process.env['MEDIA_IMGPROXY_URL'];
const imageOrigins = imageService ? new URL(imageService).origin : '';
// The admin frames theme previews (ADR-0022): its origin, from APP_URL.
const appUrl = process.env['APP_URL'];
// New store versions come from the platform's worker with their own token (P3-07).
const cacheToken = process.env['STOREFRONT_CACHE_TOKEN'] ?? '';
const adminOrigin = appUrl ? new URL(appUrl).origin : '';

const wrangler = spawn(
  'pnpm',
  [
    'exec',
    'wrangler',
    'dev',
    ...(token ? ['--var', `STOREFRONT_API_TOKEN:${token}`] : []),
    ...(imageOrigins ? ['--var', `IMAGE_ORIGINS:${imageOrigins}`] : []),
    ...(adminOrigin ? ['--var', `ADMIN_ORIGIN:${adminOrigin}`] : []),
    ...(cacheToken ? ['--var', `CACHE_TOKEN:${cacheToken}`] : []),
  ],
  { cwd: STOREFRONT_FOLDER, env: WRANGLER_ENV, stdio: 'inherit' },
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => wrangler.kill(signal));
}
wrangler.once('exit', (code) => process.exit(code ?? 0));
