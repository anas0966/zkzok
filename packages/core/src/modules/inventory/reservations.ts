/**
 * Stock held for orders (P4-05): an order's units are reserved at the store's locations that
 * fulfil online orders, in their priority, inside the order's own transaction. Each level is
 * locked and changed by a conditional update, so two orders for the last unit cannot both
 * take it. Reserved units stay on hand until the order is fulfilled or cancelled (P4-06, P4-07).
 * @module inventory
 */
import type { TenantTransaction } from '@zkzok/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { listVariantSummaries, type VariantSummary } from '../catalog/index.ts';
import { recordOutboxEvent } from '../events/index.ts';
import { InventoryError } from './access.ts';
import { inventoryLevels, locations, locationStores } from './schema.ts';

/** Units of a variant reserved at one location for an order. */
export interface StockReservation {
  readonly variantId: string;
  readonly locationId: string;
  readonly quantity: number;
}

/**
 * Reserves an order's units: for each variant, at the store's locations that fulfil online
 * orders (enabled, not archived), first by priority, as many as each still has available.
 * Variants are taken in id order, so concurrent orders lock levels in the same order.
 *
 * @param tx - The order's transaction, in the store's and its account's context.
 * @param storeId - The store.
 * @param lines - The variants that count their stock, and the units each needs.
 * @returns The units reserved, by variant and location.
 * @throws InventoryError `INSUFFICIENT_STOCK` naming, as its field, the first variant whose
 *   units are not all available; nothing is reserved then (the transaction rolls back).
 */
export async function reserveOrderStock(
  tx: TenantTransaction,
  storeId: string,
  lines: readonly { readonly variantId: string; readonly quantity: number }[],
): Promise<StockReservation[]> {
  if (lines.length === 0) return [];
  const selling = await tx
    .select({ locationId: locationStores.locationId, priority: locationStores.priority })
    .from(locationStores)
    .innerJoin(locations, eq(locations.id, locationStores.locationId))
    .where(
      and(
        eq(locationStores.storeId, storeId),
        eq(locationStores.enabled, true),
        eq(locationStores.fulfilsOnline, true),
        isNull(locations.archivedAt),
      ),
    )
    .orderBy(asc(locationStores.priority));
  const priority = new Map(selling.map((row, index) => [row.locationId, index]));
  const reservations: StockReservation[] = [];
  const summaries = new Map(
    (
      await listVariantSummaries(
        tx,
        lines.map((line) => line.variantId),
      )
    ).map((variant) => [variant.id, variant]),
  );
  const ordered = [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId));
  for (const line of ordered) {
    const levels =
      selling.length === 0
        ? []
        : await tx
            .select({
              locationId: inventoryLevels.locationId,
              onHand: inventoryLevels.onHand,
              reserved: inventoryLevels.reserved,
            })
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.storeId, storeId),
                eq(inventoryLevels.variantId, line.variantId),
                inArray(
                  inventoryLevels.locationId,
                  selling.map((row) => row.locationId),
                ),
              ),
            )
            .orderBy(asc(inventoryLevels.locationId))
            .for('update');
    levels.sort((a, b) => (priority.get(a.locationId) ?? 0) - (priority.get(b.locationId) ?? 0));
    const availableBefore = levels.reduce((sum, level) => sum + level.onHand - level.reserved, 0);
    let remaining = line.quantity;
    for (const level of levels) {
      const take = Math.min(remaining, level.onHand - level.reserved);
      if (take <= 0) continue;
      const [held] = await tx
        .update(inventoryLevels)
        .set({ reserved: sql`${inventoryLevels.reserved} + ${take}`, updatedAt: new Date() })
        .where(
          and(
            eq(inventoryLevels.storeId, storeId),
            eq(inventoryLevels.variantId, line.variantId),
            eq(inventoryLevels.locationId, level.locationId),
            sql`${inventoryLevels.onHand} - ${inventoryLevels.reserved} >= ${take}`,
          ),
        )
        .returning({ reserved: inventoryLevels.reserved });
      if (!held) continue;
      reservations.push({
        variantId: line.variantId,
        locationId: level.locationId,
        quantity: take,
      });
      remaining -= take;
      if (remaining === 0) break;
    }
    if (remaining > 0) throw new InventoryError('INSUFFICIENT_STOCK', line.variantId);
    const variant = summaries.get(line.variantId);
    if (variant) {
      await recordLowStockCrossing(tx, storeId, variant, availableBefore, line.quantity);
    }
  }
  return reservations;
}

/**
 * Records `inventory.lowStock` when a sale takes a counted variant's stock for sale from above
 * its alert level to at or below it (P4-09): once per crossing, never on each sale below.
 *
 * @param tx - The order's transaction.
 * @param storeId - The store.
 * @param variant - The variant, its title and alert level.
 * @param before - The units for sale before the sale.
 * @param sold - The units the sale takes.
 * @returns Resolves once recorded (or nothing crossed).
 */
async function recordLowStockCrossing(
  tx: TenantTransaction,
  storeId: string,
  variant: VariantSummary,
  before: number,
  sold: number,
): Promise<void> {
  const after = before - sold;
  if (!variant.trackQuantity || before <= variant.lowStockThreshold) return;
  if (after > variant.lowStockThreshold) return;
  await recordOutboxEvent(tx, storeId, {
    kind: 'inventory.lowStock',
    payload: {
      variantId: variant.id,
      productId: variant.productId,
      productTitle: variant.productTitle,
      optionValues: variant.optionValues,
      available: after,
      threshold: variant.lowStockThreshold,
    },
  });
}

/**
 * Gives back an order's reserved units (a cancelled order, P4-06): each reservation lowers
 * its level's reserved units, never below zero (a level counted down in the meantime keeps
 * what is left).
 *
 * @param tx - The order's transaction, in the store's and its account's context.
 * @param storeId - The store.
 * @param reservations - The units reserved, by variant and location.
 * @returns Resolves once given back.
 * @see reserveOrderStock - the reservation.
 */
export async function releaseOrderStock(
  tx: TenantTransaction,
  storeId: string,
  reservations: readonly StockReservation[],
): Promise<void> {
  for (const held of reservations) {
    await tx
      .update(inventoryLevels)
      .set({
        reserved: sql`greatest(${inventoryLevels.reserved} - ${held.quantity}, 0)`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryLevels.storeId, storeId),
          eq(inventoryLevels.variantId, held.variantId),
          eq(inventoryLevels.locationId, held.locationId),
        ),
      );
  }
}
