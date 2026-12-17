/**
 * Registers a host for a store in the local `STORE_HOSTS` table, for development before the
 * domains task (P3-08) writes it from the platform:
 * `pnpm --filter @zkzok/storefront host:add <host> <storeId> [ar|en]`.
 * @module storefront
 */
import { buildStoreHostKey, normalizeRequestHost } from '../src/hosts.ts';
import { runWrangler } from './wrangler.ts';

const [hostArgument = '', storeId = '', locale = 'ar'] = process.argv.slice(2);
const host = normalizeRequestHost(hostArgument);
if (!host || !storeId) {
  console.error(
    'Usage: host:add <host> <storeId> [ar|en]   e.g. host:add my-shop.localhost <uuid>',
  );
  process.exit(1);
}
runWrangler([
  'kv',
  'key',
  'put',
  buildStoreHostKey(host),
  JSON.stringify({ storeId, primaryHost: host, defaultLocale: locale }),
  '--binding',
  'STORE_HOSTS',
  '--local',
]);
// The command's result, for the developer who ran it.
console.warn(`http://${host}:4330/ now opens store ${storeId}.`);
