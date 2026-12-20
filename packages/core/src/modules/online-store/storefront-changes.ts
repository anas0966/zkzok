/**
 * The storefront's outbox and its publisher (P3-07, ADR-0025): the database's triggers note
 * each store whose pages changed; the worker gives each such store a new page-cache version
 * on the storefront Worker, with its hosts when they changed (P3-08a, ADR-0026), then clears
 * what it sent. A failed send leaves the outbox as it
 * was, so the next pass sends it again; pages also expire after an hour either way.
 * @module online-store
 */
import { randomBytes } from 'node:crypto';
import type { DatabaseClient } from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { listStoreHosts, type StoreHostList } from '../domains/index.ts';

/** The channel the triggers notify on (migration 0041). */
export const STOREFRONT_CHANGE_CHANNEL = 'storefront_changes';

/**
 * The tables whose changes the store's pages show, each with a trigger (migration 0041). A
 * new table a page reads joins this list and gets its trigger in its own migration.
 */
export const STOREFRONT_CHANGE_TABLES = [
  'products',
  'product_options',
  'product_variants',
  'product_translations',
  'product_media',
  'variant_market_prices',
  'collections',
  'collection_products',
  'inventory_levels',
  'location_stores',
  'store_inventory_settings',
  'media_assets',
  'theme_versions',
  'theme_version_media',
  'store_pages',
  'store_menus',
  'store_redirects',
  'store_preferences',
  'stores',
  'store_domains',
] as const;

/** A store whose pages changed, up to which outbox row. */
export interface StorefrontChange {
  readonly storeId: string;
  /** The last outbox row seen for it: clearing stops there, so later rows stay. */
  readonly lastChange: number;
  /** Whether its hosts changed too (its domains, or the store itself). */
  readonly hosts: boolean;
}

/** A store's update, as the Worker receives it: a new page-cache version, and its hosts. */
export interface StoreCacheVersion {
  readonly storeId: string;
  readonly version: string;
  /** Every host of the store, when they changed; an empty list for a store not public. */
  readonly hosts?: StoreHostList;
}

/**
 * Lists the stores whose pages changed since their last version (at most 500 per pass).
 *
 * @param client - The database client (the app's role: the function reads as the owner).
 * @returns The stores, oldest change first.
 */
export async function listStorefrontChanges(client: DatabaseClient): Promise<StorefrontChange[]> {
  const rows = await client.db.execute<{ store_id: string; last_change: string; hosts: boolean }>(
    sql`select store_id, last_change, hosts from list_storefront_changes()`,
  );
  return rows.map((row) => ({
    storeId: row.store_id,
    lastChange: Number(row.last_change),
    hosts: row.hosts,
  }));
}

/**
 * Clears a store's outbox rows up to the one its version was sent for; rows written since
 * stay for the next pass.
 *
 * @param client - The database client.
 * @param change - The store and its last sent row.
 * @returns How many rows were cleared.
 */
export async function clearStorefrontChange(
  client: DatabaseClient,
  change: StorefrontChange,
): Promise<number> {
  const [row] = await client.db.execute<{ cleared: number }>(
    sql`select clear_storefront_changes(${change.storeId}::uuid, ${change.lastChange}::bigint) as cleared`,
  );
  return row?.cleared ?? 0;
}

/**
 * Makes a new page-cache version: random, so a version never repeats, even when an older
 * transaction commits after a newer one (ADR-0025).
 *
 * @returns 16 hexadecimal characters.
 */
export function createStoreCacheVersion(): string {
  return randomBytes(8).toString('hex');
}

/** Where the publisher sends versions: the storefront Worker and its shared token. */
export interface StorefrontCacheTarget {
  /** The Worker's origin, e.g. `http://127.0.0.1:4330`. */
  readonly origin: string;
  /** `STOREFRONT_CACHE_TOKEN`, known to the worker and the Worker only. */
  readonly token: string;
  /** The fetch to use (the runtime's; tests pass a fake). */
  readonly fetcher?: typeof fetch;
  /** A store's free address host, from its subdomain (`STOREFRONT_URL_TEMPLATE`). */
  readonly buildFreeHost: (subdomain: string) => string;
}

/** The path the Worker takes store updates on (`page-cache.ts` in the storefront). */
const UPDATES_PATH = '/_platform/store-updates';

/**
 * Sends the changed stores' new versions to the Worker in one request, with the hosts of
 * those whose hosts changed, then clears what was sent. Nothing is cleared when the Worker
 * does not accept them.
 *
 * @param client - The database client.
 * @param target - The Worker and its token.
 * @returns How many stores got a new version.
 * @throws Error when the Worker cannot be reached or refuses (the outbox stays).
 * @see listStorefrontChanges - what changed.
 */
export async function publishStorefrontVersions(
  client: DatabaseClient,
  target: StorefrontCacheTarget,
): Promise<number> {
  const changes = await listStorefrontChanges(client);
  if (changes.length === 0) return 0;
  const updates: StoreCacheVersion[] = await Promise.all(
    changes.map(async (change) => ({
      storeId: change.storeId,
      version: createStoreCacheVersion(),
      ...(change.hosts
        ? { hosts: await listStoreHosts(client, change.storeId, target.buildFreeHost) }
        : {}),
    })),
  );
  const response = await (target.fetcher ?? fetch)(`${target.origin}${UPDATES_PATH}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${target.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ stores: updates }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`storefront refused versions: ${String(response.status)}`);
  for (const change of changes) await clearStorefrontChange(client, change);
  return changes.length;
}

/** A running publisher. */
export interface StorefrontCachePublisher {
  /** Stops listening and waits for the pass in progress. */
  readonly stop: () => Promise<void>;
}

/** Seconds between passes when no notification arrives (a lost one, a restart). */
const SWEEP_SECONDS = 30;

/**
 * Starts publishing versions: a pass on each trigger notification and every 30 seconds.
 * Passes never overlap; a notification during a pass asks for one more after it. A failed
 * pass is logged and retried by the next one.
 *
 * @param client - The database client.
 * @param target - The Worker and its token.
 * @param log - Where failures go (the worker's logger).
 * @returns The publisher.
 * @see publishStorefrontVersions - one pass.
 */
export async function startStorefrontCachePublisher(
  client: DatabaseClient,
  target: StorefrontCacheTarget,
  log: (message: string) => void = console.error,
): Promise<StorefrontCachePublisher> {
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  const runPass = (): void => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = publishStorefrontVersions(client, target)
      .then(() => undefined)
      .catch((error: unknown) => {
        log(`storefront cache: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        running = null;
        if (again) {
          again = false;
          runPass();
        }
      });
  };
  const listener = await client.pool.listen(STOREFRONT_CHANGE_CHANNEL, runPass, runPass);
  const timer = setInterval(runPass, SWEEP_SECONDS * 1000);
  return {
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await listener.unlisten();
      await running;
    },
  };
}
