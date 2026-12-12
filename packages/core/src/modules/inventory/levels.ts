/**
 * Quantities of the inventory module (P2-07): a store's stock of each variant at each of its
 * locations, changed only by difference (so two changes at once both count), never below
 * zero, each change written to the history.
 * @module inventory
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, desc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { listVariantSummaries, type VariantSummary } from '../catalog/index.ts';
import {
  InventoryError,
  parseInventoryInput,
  requireStoreInventoryAccess,
  type InventoryLevel,
  type InventoryMovement,
} from './access.ts';
import { ADJUSTMENT_INPUT, COUNT_INPUT, type AdjustmentInput, type CountInput } from './inputs.ts';
import { listStockLocationIds } from './locations.ts';
import type { AdjustmentReason, MovementReason } from './rules.ts';
import { inventoryLevels, inventoryMovements } from './schema.ts';

/** Which quantity row a change is for. */
export interface LevelKey {
  readonly accountId: string;
  readonly locationId: string;
  readonly storeId: string;
  readonly variantId: string;
}

/** The Postgres code for a foreign key violation. */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Tells whether an error is a foreign key violation (a variant that is not the store's).
 *
 * @param error - What the database threw.
 * @returns True for a foreign key violation.
 */
function isForeignKeyViolation(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause;
  return cause?.code === FOREIGN_KEY_VIOLATION;
}

/**
 * Adds to one of a level's quantities by difference in one statement: a rise creates the row
 * if needed; a fall only happens when enough is there.
 *
 * @param tx - The transaction.
 * @param key - The level.
 * @param column - `on_hand` or `incoming`.
 * @param delta - The change (not zero).
 * @returns The quantity after, or `null` when a fall would go below zero.
 * @throws InventoryError `VALIDATION` on `variantId` (not the store's variant).
 */
async function applyLevelChange(
  tx: TenantTransaction,
  key: LevelKey,
  column: 'onHand' | 'incoming',
  delta: number,
): Promise<number | null> {
  const target = inventoryLevels[column];
  const where = and(
    eq(inventoryLevels.locationId, key.locationId),
    eq(inventoryLevels.storeId, key.storeId),
    eq(inventoryLevels.variantId, key.variantId),
  );
  if (delta < 0) {
    const [changed] = await tx
      .update(inventoryLevels)
      .set({ [column]: sql`${target} + ${delta}`, updatedAt: new Date() })
      .where(and(where, sql`${target} + ${delta} >= 0`))
      .returning({ after: target });
    return changed?.after ?? null;
  }
  try {
    const [changed] = await tx
      .insert(inventoryLevels)
      .values({ ...key, [column]: delta })
      .onConflictDoUpdate({
        target: [inventoryLevels.locationId, inventoryLevels.storeId, inventoryLevels.variantId],
        set: { [column]: sql`${target} + ${delta}`, updatedAt: new Date() },
      })
      .returning({ after: target });
    return changed?.after ?? null;
  } catch (error) {
    if (isForeignKeyViolation(error)) throw new InventoryError('VALIDATION', 'variantId');
    throw error;
  }
}

/**
 * Changes a level's on-hand quantity by difference and writes the change to the history.
 *
 * @param tx - The transaction.
 * @param key - The level.
 * @param change - The difference, why, and the note, person and transfer if any.
 * @param change.delta - The difference.
 * @param change.reason - Why.
 * @param change.note - A note, if any.
 * @param change.actorUserId - Who did it.
 * @param change.transferId - The transfer it belongs to, if any.
 * @param field - The input field to name when there is not enough.
 * @returns The quantity after.
 * @throws InventoryError `INSUFFICIENT_STOCK` (on `field`), `VALIDATION`.
 * @see applyIncomingChange - the quantity on its way.
 */
export async function applyOnHandChange(
  tx: TenantTransaction,
  key: LevelKey,
  change: {
    readonly delta: number;
    readonly reason: MovementReason;
    readonly note?: string | null;
    readonly actorUserId: string;
    readonly transferId?: string;
  },
  field = 'delta',
): Promise<number> {
  const after = await applyLevelChange(tx, key, 'onHand', change.delta);
  if (after === null) throw new InventoryError('INSUFFICIENT_STOCK', field);
  await tx.insert(inventoryMovements).values({
    ...key,
    delta: change.delta,
    onHandAfter: after,
    reason: change.reason,
    note: change.note ?? null,
    actorUserId: change.actorUserId,
    transferId: change.transferId ?? null,
  });
  return after;
}

/**
 * Changes a level's incoming quantity (stock on its way in a transfer) by difference.
 *
 * @param tx - The transaction.
 * @param key - The level.
 * @param delta - The difference.
 * @returns The quantity after.
 * @throws InventoryError `INVALID_STATE` when it would go below zero (a broken transfer).
 * @see applyOnHandChange - the stock there.
 */
export async function applyIncomingChange(
  tx: TenantTransaction,
  key: LevelKey,
  delta: number,
): Promise<number> {
  const after = await applyLevelChange(tx, key, 'incoming', delta);
  if (after === null) throw new InventoryError('INVALID_STATE', 'incoming');
  return after;
}

/**
 * Changes one of a store's levels by a difference worked out inside the transaction, after
 * checking the person, the location and the input, and returns the level after.
 *
 * @param client - The database client.
 * @param userId - Who changes it (needs products: edit in the store).
 * @param storeId - The store.
 * @param target - The location and variant.
 * @param target.locationId - The location.
 * @param target.variantId - The variant.
 * @param change - The difference (read from the current quantity), why, and a note.
 * @param change.readDelta - Works out the difference from the quantity on hand now.
 * @param change.reason - Why.
 * @param change.note - A note, if any.
 * @returns The level after (unchanged when the difference is zero).
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `INSUFFICIENT_STOCK`.
 */
async function applyStoreLevelChange(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  target: { readonly locationId: string; readonly variantId: string },
  change: {
    readonly readDelta: (onHand: number) => number;
    readonly reason: AdjustmentReason;
    readonly note: string | null;
  },
): Promise<InventoryLevel> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'products', 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const usable = await listStockLocationIds(tx, storeId, [target.locationId]);
    if (!usable.has(target.locationId)) throw new InventoryError('VALIDATION', 'locationId');
    const key = { accountId: scope.context.accountId, storeId, ...target };
    const where = and(
      eq(inventoryLevels.locationId, key.locationId),
      eq(inventoryLevels.storeId, storeId),
      eq(inventoryLevels.variantId, key.variantId),
    );
    const [current] = await tx.select().from(inventoryLevels).where(where).for('update');
    const delta = change.readDelta(current?.onHand ?? 0);
    if (delta !== 0) {
      await applyOnHandChange(tx, key, {
        delta,
        reason: change.reason,
        note: change.note,
        actorUserId: userId,
      });
    }
    const [level] = await tx.select().from(inventoryLevels).where(where);
    if (level) return level;
    // Counting zero where nothing was held records nothing.
    return { ...key, onHand: 0, reserved: 0, incoming: 0, updatedAt: new Date() };
  });
}

/**
 * Changes a store's quantity by difference, with a reason kept in the history.
 *
 * @param client - The database client.
 * @param userId - Who changes it (needs products: edit in the store).
 * @param storeId - The store.
 * @param input - The location, variant, difference, reason and note.
 * @returns The level after.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`locationId` not
 *   the store's, `variantId` not its variant), `INSUFFICIENT_STOCK` (would go below zero).
 * @see applyInventoryCount - setting a counted quantity instead.
 */
export async function applyInventoryAdjustment(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: AdjustmentInput,
): Promise<InventoryLevel> {
  const parsed = parseInventoryInput(ADJUSTMENT_INPUT, input);
  return applyStoreLevelChange(client, userId, storeId, parsed, {
    readDelta: () => parsed.delta,
    reason: parsed.reason,
    note: parsed.note,
  });
}

/**
 * Sets a store's quantity to a counted number (imports, stock counts): the difference from
 * what is on hand now is recorded in the history, worked out under a row lock, so a change
 * made meanwhile is not lost.
 *
 * @param client - The database client.
 * @param userId - Who counts (needs products: edit in the store).
 * @param storeId - The store.
 * @param input - The location, variant, quantity counted, reason and note.
 * @returns The level after.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see applyInventoryAdjustment - changing by a difference.
 */
export async function applyInventoryCount(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: CountInput,
): Promise<InventoryLevel> {
  const parsed = parseInventoryInput(COUNT_INPUT, input);
  return applyStoreLevelChange(client, userId, storeId, parsed, {
    readDelta: (onHand) => parsed.onHand - onHand,
    reason: parsed.reason,
    note: parsed.note,
  });
}

/** A level with the variant it counts. */
export interface StoreStockRow {
  readonly level: InventoryLevel;
  readonly variant: VariantSummary;
}

/**
 * Reads a store's levels with their variants, in the store's transaction.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param filters - Locations, variants, and whether only stock on hand counts.
 * @param filters.locationIds - Only these locations.
 * @param filters.variantIds - Only these variants.
 * @param filters.inStockOnly - Only levels with stock on hand.
 * @returns The rows, by product.
 */
export async function readStoreStock(
  tx: TenantTransaction,
  storeId: string,
  filters: {
    readonly locationIds?: readonly string[];
    readonly variantIds?: readonly string[];
    readonly inStockOnly?: boolean;
  },
): Promise<StoreStockRow[]> {
  const conditions: (SQL | undefined)[] = [
    eq(inventoryLevels.storeId, storeId),
    filters.locationIds ? inArray(inventoryLevels.locationId, [...filters.locationIds]) : undefined,
    filters.variantIds ? inArray(inventoryLevels.variantId, [...filters.variantIds]) : undefined,
    filters.inStockOnly ? gt(inventoryLevels.onHand, 0) : undefined,
  ];
  const levels = await tx
    .select()
    .from(inventoryLevels)
    .where(and(...conditions));
  const variants = await listVariantSummaries(tx, [
    ...new Set(levels.map((level) => level.variantId)),
  ]);
  return variants.flatMap((variant) =>
    levels.filter((level) => level.variantId === variant.id).map((level) => ({ level, variant })),
  );
}

/** A history row with the variant it concerns (none once the variant is deleted). */
export interface MovementRow {
  readonly movement: InventoryMovement;
  readonly variant: VariantSummary | null;
}

/**
 * Lists a store's stock history, newest first: by variant or location, a page at a time.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view in the store).
 * @param storeId - The store.
 * @param query - A variant, a location, and how many.
 * @param query.variantId - Only this variant.
 * @param query.locationId - Only this location.
 * @param query.limit - The most rows (up to 200; 50 by default).
 * @returns The history rows.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listInventoryMovements(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: { readonly variantId?: string; readonly locationId?: string; readonly limit?: number },
): Promise<MovementRow[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'products', 'view');
  const parsed = parseInventoryInput(
    z.object({
      variantId: z.uuid().optional(),
      locationId: z.uuid().optional(),
      limit: z.number().int().min(1).max(200).default(50),
    }),
    query,
  );
  return runInTenantContext(client, scope.context, async (tx) => {
    const movements = await tx
      .select()
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.storeId, storeId),
          parsed.variantId ? eq(inventoryMovements.variantId, parsed.variantId) : undefined,
          parsed.locationId ? eq(inventoryMovements.locationId, parsed.locationId) : undefined,
        ),
      )
      .orderBy(desc(inventoryMovements.occurredAt), desc(inventoryMovements.id))
      .limit(parsed.limit);
    const variants = new Map(
      (await listVariantSummaries(tx, [...new Set(movements.map((row) => row.variantId))])).map(
        (variant) => [variant.id, variant],
      ),
    );
    return movements.map((movement) => ({
      movement,
      variant: variants.get(movement.variantId) ?? null,
    }));
  });
}

/**
 * Builds the available stock of some variants as SQL (on hand less reserved, summed over the
 * store's locations; RLS keeps it to the store). Catalog uses it for `inventory_stock`
 * collection conditions without reading inventory tables.
 *
 * @param variantIds - A subquery of variant ids (built by catalog).
 * @returns The SQL sum, 0 when there is no stock.
 * @see connectInventoryToCatalog - registers it.
 */
export function buildVariantStockSum(variantIds: SQL): SQL {
  return sql`coalesce((select sum(greatest(${inventoryLevels.onHand} - ${inventoryLevels.reserved}, 0)) from ${inventoryLevels} where ${inventoryLevels.variantId} in (${variantIds})), 0)`;
}
