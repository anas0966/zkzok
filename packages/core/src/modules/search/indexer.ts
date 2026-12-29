/**
 * Keeping the product index current (P5-11, ADR-0034): the database's triggers note each
 * product that changed (migration 0094); a pass reads up to 500, builds their documents
 * through the catalog, sends them (or removes the deleted ones), waits for the engine to take
 * them, then clears what it sent. A failed pass clears nothing, so the next pass sends again.
 * @module search
 */
import {
  runInTenantContext,
  startNotifiedPasses,
  type DatabaseClient,
  type NotifiedPasses,
} from '@zkzok/db';
import { sql, type SQL } from 'drizzle-orm';
import { listProductSearchDocuments, listStoreProductIds } from '../catalog/index.ts';
import type { SearchEngine } from './engine.ts';

/** The channel the triggers notify on (migration 0094). */
export const SEARCH_CHANGE_CHANNEL = 'search_changes';

/** Seconds between passes when no notification arrives (a lost one, a restart). */
const SWEEP_SECONDS = 30;

/** A product that changed, up to which outbox row. */
interface SearchChange {
  readonly storeId: string;
  readonly productId: string;
  readonly lastChange: number;
}

/**
 * Builds a SQL array of values of one type (ids, outbox rows).
 *
 * @param values - The values.
 * @param type - Their SQL type.
 * @returns The array expression.
 */
function buildSqlArray(values: readonly (string | number)[], type: 'uuid' | 'bigint'): SQL {
  return sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::${sql.raw(type)}[]`;
}

/**
 * Lists the products to index next (at most 500), oldest change first.
 *
 * @param client - The database client (the function reads as the owner).
 * @returns The changes.
 */
async function listSearchChanges(client: DatabaseClient): Promise<SearchChange[]> {
  const rows = await client.db.execute<{
    store_id: string;
    product_id: string;
    last_change: string;
  }>(sql`select store_id, product_id, last_change from list_search_changes()`);
  return rows.map((row) => ({
    storeId: row.store_id,
    productId: row.product_id,
    lastChange: Number(row.last_change),
  }));
}

/**
 * Clears what was indexed: each product's outbox rows up to the one seen.
 *
 * @param client - The database client.
 * @param changes - The products sent.
 * @returns How many rows were cleared.
 */
async function clearSearchChanges(
  client: DatabaseClient,
  changes: readonly SearchChange[],
): Promise<number> {
  const [row] = await client.db.execute<{ cleared: number }>(
    sql`select clear_search_changes(${buildSqlArray(
      changes.map((change) => change.storeId),
      'uuid',
    )}, ${buildSqlArray(
      changes.map((change) => change.productId),
      'uuid',
    )}, ${buildSqlArray(
      changes.map((change) => change.lastChange),
      'bigint',
    )}) as cleared`,
  );
  return row?.cleared ?? 0;
}

/**
 * Runs one indexing pass: the changed products' documents sent, the deleted ones removed.
 *
 * @param client - The database client.
 * @param engine - The engine.
 * @returns How many products were indexed or removed.
 * @throws Error when the engine refuses or cannot be reached (the outbox stays).
 * @see listProductSearchDocuments - each document, read through the catalog.
 */
export async function syncSearchChanges(
  client: DatabaseClient,
  engine: SearchEngine,
): Promise<number> {
  const changes = await listSearchChanges(client);
  if (changes.length === 0) return 0;
  const byStore = new Map<string, SearchChange[]>();
  for (const change of changes) {
    byStore.set(change.storeId, [...(byStore.get(change.storeId) ?? []), change]);
  }
  const documents = [];
  const removed: string[] = [];
  for (const [storeId, storeChanges] of byStore) {
    const ids = storeChanges.map((change) => change.productId);
    const found = await runInTenantContext(client, { storeId }, (tx) =>
      listProductSearchDocuments(tx, ids),
    );
    documents.push(...found);
    const kept = new Set(found.map((document) => document.id));
    removed.push(...ids.filter((id) => !kept.has(id)));
  }
  const index = engine.client.index(engine.config.productIndex);
  const tasks = [
    ...(documents.length > 0 ? [index.addDocuments(documents).waitTask()] : []),
    ...(removed.length > 0 ? [index.deleteDocuments(removed).waitTask()] : []),
  ];
  for (const task of await Promise.all(tasks)) {
    if (task.status === 'failed') throw new Error(`search index: ${task.error?.code ?? 'failed'}`);
  }
  await clearSearchChanges(client, changes);
  return changes.length;
}

/**
 * Notes every product of a store for indexing (a reindex, or its synonyms changed): the ids
 * are read under the store's own RLS; the database function only writes them.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns How many products were noted.
 * @see listStoreProductIds - the store's products.
 */
export async function requestStoreReindex(
  client: DatabaseClient,
  storeId: string,
): Promise<number> {
  const ids = await runInTenantContext(client, { storeId }, (tx) => listStoreProductIds(tx));
  if (ids.length === 0) return 0;
  const [row] = await client.db.execute<{ added: number }>(
    sql`select record_search_changes(${storeId}::uuid, ${buildSqlArray(ids, 'uuid')}) as added`,
  );
  return row?.added ?? 0;
}

/** A running indexer. */
export type ProductIndexer = NotifiedPasses;

/**
 * Starts indexing: a pass on each trigger notification and every 30 seconds; passes never
 * overlap, and a failed one is logged and retried by the next.
 *
 * @param client - The database client.
 * @param engine - The engine.
 * @param log - Where failures go (the worker's logger).
 * @returns The indexer.
 * @see syncSearchChanges - one pass.
 */
export function startProductIndexer(
  client: DatabaseClient,
  engine: SearchEngine,
  log: (message: string) => void = console.error,
): Promise<ProductIndexer> {
  return startNotifiedPasses(client, {
    channel: SEARCH_CHANGE_CHANNEL,
    sweepSeconds: SWEEP_SECONDS,
    runPass: () => syncSearchChanges(client, engine),
    log: (error) => {
      log(`search index: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
}
