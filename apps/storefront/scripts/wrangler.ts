/**
 * Runs wrangler from the storefront folder, quietly and without telemetry (P3-02).
 * @module storefront
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * Wrangler's environment: no telemetry, and no download of Cloudflare's request metadata
 * (`request.cf`), which the storefront does not read; runs stay offline and repeatable.
 */
export const WRANGLER_ENV = {
  ...process.env,
  WRANGLER_SEND_METRICS: 'false',
  CLOUDFLARE_CF_FETCH_ENABLED: 'false',
};

/** The storefront app's folder, where `wrangler.jsonc` lives. */
export const STOREFRONT_FOLDER = join(import.meta.dirname, '..');

/**
 * Runs a wrangler command and waits for it.
 *
 * @param args - Its arguments.
 * @returns Its standard output.
 * @throws When wrangler exits with an error.
 */
export function runWrangler(args: readonly string[]): string {
  return execFileSync('pnpm', ['exec', 'wrangler', ...args], {
    cwd: STOREFRONT_FOLDER,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: WRANGLER_ENV,
  });
}
