/**
 * The worker's billing pass (P5-12, ADR-0035): every few minutes it starts the subscription of
 * each store whose setup just finished, then moves on every subscription something is due
 * for (a trial's or period's end, a dunning step), each in its own account's transaction. The
 * stores are found through the owner's functions (migration 0098); a store that fails is
 * logged and tried again on the next pass, without holding up the others.
 * @module billing
 */
import {
  runInTenantContext,
  startNotifiedPasses,
  type DatabaseClient,
  type NotifiedPasses,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import { runSubscriptionStep, ensureStoreSubscription, type BillingNotifier } from './engine.ts';
import type { BillingGateway } from './gateway.ts';

/** A channel no one notifies on: the pass runs on its timer. */
const BILLING_CHANNEL = 'billing_due';

/** Seconds between passes. */
const BILLING_PASS_SECONDS = 300;

/** A store and its account, as the owner's functions list them. */
interface BillingTarget {
  readonly storeId: string;
  readonly accountId: string;
}

/**
 * Lists stores through one of the owner's functions.
 *
 * @param client - The database client.
 * @param query - The function's call.
 * @returns The stores and their accounts.
 */
async function listBillingTargets(
  client: DatabaseClient,
  query: ReturnType<typeof sql>,
): Promise<BillingTarget[]> {
  const rows = await client.db.execute<{ store_id: string; account_id: string }>(query);
  return rows.map((row) => ({ storeId: row.store_id, accountId: row.account_id }));
}

/**
 * Runs one billing pass.
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param notify - Where the owners are told.
 * @param now - The current time.
 * @param log - Where a store's failure goes.
 * @returns How many subscriptions were started or moved on.
 * @see runSubscriptionStep - one store's step.
 */
export async function runBillingPass(
  client: DatabaseClient,
  gateway: BillingGateway,
  notify: BillingNotifier,
  now: Date = new Date(),
  log: (message: string) => void = console.error,
): Promise<number> {
  let moved = 0;
  /**
   * Runs one store's work, logging its failure instead of stopping the pass.
   *
   * @param target - The store and its account.
   * @param work - What to do in its account's transaction.
   */
  const runForStore = async (
    target: BillingTarget,
    work: Parameters<typeof runInTenantContext>[2],
  ): Promise<void> => {
    try {
      await runInTenantContext(client, { accountId: target.accountId }, work);
      moved += 1;
    } catch (error) {
      log(`billing ${target.storeId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  for (const target of await listBillingTargets(
    client,
    sql`select store_id, account_id from list_unsubscribed_stores()`,
  )) {
    await runForStore(target, (tx) => ensureStoreSubscription(tx, target.storeId, now));
  }
  for (const target of await listBillingTargets(
    client,
    sql`select store_id, account_id from list_due_subscriptions(${now.toISOString()}::timestamptz)`,
  )) {
    await runForStore(target, (tx) =>
      runSubscriptionStep(tx, gateway, target.storeId, now, notify),
    );
  }
  return moved;
}

/** A running billing worker. */
export type BillingWorker = NotifiedPasses;

/**
 * Starts the billing pass every five minutes (passes never overlap).
 *
 * @param client - The database client.
 * @param gateway - The gateway.
 * @param notify - Where the owners are told.
 * @param log - Where failures go.
 * @returns The worker.
 * @see runBillingPass - one pass.
 */
export function startBillingWorker(
  client: DatabaseClient,
  gateway: BillingGateway,
  notify: BillingNotifier,
  log: (message: string) => void = console.error,
): Promise<BillingWorker> {
  return startNotifiedPasses(client, {
    channel: BILLING_CHANNEL,
    sweepSeconds: BILLING_PASS_SECONDS,
    runPass: () => runBillingPass(client, gateway, notify, new Date(), log),
    log: (error) => {
      log(`billing: ${error instanceof Error ? error.message : String(error)}`);
    },
  });
}
