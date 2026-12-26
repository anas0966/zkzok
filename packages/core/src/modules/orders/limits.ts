/**
 * The monthly order limit before verification, as the orders see it (P5-03): how many orders
 * the store took this month, for the checkout's decision and for screens 150 and 156.
 * @module orders
 */
import {
  runInTenantContext,
  type DatabaseClient,
  type TenantContext,
  type TenantTransaction,
} from '@zkzok/db';
import { count, gte } from 'drizzle-orm';
import { readOrderMonthStart, readStoreOrderLimit } from '../verification/index.ts';
import { requireOrdersAccess } from './admin.ts';
import { orders } from './schema.ts';

/** The store's orders this month against its limit (screens 150 and 156). */
export interface StoreOrderUsage {
  readonly ordersThisMonth: number;
  /** The limit, or `null` once verified or during the grace. */
  readonly limit: number | null;
}

/**
 * Counts the store's orders placed since the start of the month (the limit before
 * verification, P5-03). Cancelled orders count: the limit is on orders received.
 *
 * @param tx - The store's transaction.
 * @param now - The moment.
 * @returns How many.
 * @see readOrderMonthStart - the month's start.
 */
export async function countOrdersSince(tx: TenantTransaction, now: Date): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(orders)
    .where(gte(orders.createdAt, readOrderMonthStart(now)));
  return row?.total ?? 0;
}

/**
 * Reads how many orders the store took this month and the limit that applies to it.
 *
 * @param client - The database client.
 * @param userId - Who reads (needs orders: view).
 * @param storeId - The store.
 * @param now - The moment.
 * @returns The count and the limit.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`.
 * @see readStoreOrderLimit - the limit.
 */
export async function readStoreOrderUsage(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  now: Date = new Date(),
): Promise<StoreOrderUsage> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  return readOrderUsageInContext(client, context, now);
}

/**
 * Reads the month's orders against the limit in a context already resolved: the merchant's,
 * or the store's own for the platform admin (127b).
 *
 * @param client - The database client.
 * @param context - The store's context.
 * @param now - The moment.
 * @returns The count and the limit.
 * @see readStoreOrderUsage - the merchant's read.
 */
export async function readOrderUsageInContext(
  client: DatabaseClient,
  context: TenantContext,
  now: Date = new Date(),
): Promise<StoreOrderUsage> {
  return runInTenantContext(client, context, async (tx) => ({
    ordersThisMonth: await countOrdersSince(tx, now),
    limit: await readStoreOrderLimit(tx, now),
  }));
}
