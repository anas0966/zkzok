/**
 * A store's plan limits as the modules that add staff or locations ask for them (P5-12,
 * ADR-0035), with no import of a module: billing owns the limits (its database function
 * `read_store_plan_limits`, migration 0099), and team, permissions and inventory count their
 * own rows and ask here, so none of them depends on billing and billing may depend on them.
 * @module billing
 */
import type { TenantTransaction } from '@zkzok/db';
import { sql } from 'drizzle-orm';

/** What a store's plan allows; `null` is unlimited (or no subscription yet: still in setup). */
export interface StorePlanLimits {
  readonly staffSeats: number | null;
  readonly locations: number | null;
}

/**
 * Reads a store's plan limits, and holds the store's usage lock until the transaction ends, so
 * two additions at once are counted one after the other.
 *
 * @param tx - The caller's transaction.
 * @param storeId - The store.
 * @returns Its limits.
 */
export async function readStorePlanLimits(
  tx: TenantTransaction,
  storeId: string,
): Promise<StorePlanLimits> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`plan-usage:${storeId}`}, 0))`,
  );
  const [row] = await tx.execute<{ staff_seats: number | null; locations: number | null }>(
    sql`select staff_seats, locations from read_store_plan_limits(${storeId}::uuid)`,
  );
  return { staffSeats: row?.staff_seats ?? null, locations: row?.locations ?? null };
}

/**
 * Tells whether a store may have one more of what a plan limits.
 *
 * @param limit - The plan's limit (`null` is unlimited).
 * @param used - How many it has now.
 * @returns True when one more fits.
 */
export function hasRoomInPlan(limit: number | null, used: number): boolean {
  return limit === null || used < limit;
}
