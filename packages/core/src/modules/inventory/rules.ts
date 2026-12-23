/**
 * Pure rules of the inventory module (P2-07): location kinds, transfer statuses and reasons,
 * adjustment reasons, fulfilment rules and limits. Dependency-free, so the admin applies
 * exactly what the server enforces.
 * @module inventory
 */

/** What a location is: a warehouse, a shop with stock, or a third party that stores for us. */
export const LOCATION_KINDS = ['warehouse', 'retail', 'third_party'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

/** Why stock was adjusted by hand (each is kept in the history). */
export const ADJUSTMENT_REASONS = [
  'received',
  'correction',
  'count',
  'damaged',
  'theft',
  'returned',
  'other',
] as const;
export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/** Why stock moved: an adjustment, or one side of a transfer. */
export type MovementReason =
  | AdjustmentReason
  | 'transfer_out'
  | 'transfer_in'
  | 'transfer_cancelled'
  // An order's units shipped from the location (P4-07).
  | 'fulfilled';

/** Where a transfer is. */
export const TRANSFER_STATUSES = ['draft', 'in_transit', 'received', 'cancelled'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

/** Why stock is being moved (screen 88). */
export const TRANSFER_REASONS = ['restock', 'rebalance', 'return', 'other'] as const;
export type TransferReason = (typeof TRANSFER_REASONS)[number];

/** How a store picks the location that fulfils an online order (used from phase 4). */
export const FULFILMENT_RULES = ['priority', 'closest'] as const;
export type FulfilmentRule = (typeof FULFILMENT_RULES)[number];

/** How far inventory values may go. */
export const INVENTORY_LIMITS = {
  /** The largest quantity one level, adjustment or transfer line may hold. */
  quantity: 10_000_000,
  nameLength: 120,
  addressLength: 255,
  noteLength: 500,
  transferLines: 250,
  capacityUnits: 1_000_000_000,
} as const;

/**
 * Units a shopper or order can still take: on hand less what is reserved, never below zero.
 *
 * @param level - On hand and reserved.
 * @returns The available units.
 */
export function calculateAvailable(level: {
  readonly onHand: number;
  readonly reserved: number;
}): number {
  return Math.max(level.onHand - level.reserved, 0);
}

/**
 * The share of a location's capacity in use, as a whole percentage.
 *
 * @param units - Units on hand there.
 * @param capacity - Its capacity in units, if known.
 * @returns 0 to 100 (or more when over capacity), or `null` without a capacity.
 */
export function calculateCapacityPercent(units: number, capacity: number | null): number | null {
  if (!capacity) return null;
  return Math.round((units * 100) / capacity);
}

/** Where a variant's stock stands (P2-08): not counted, none, low, or enough. */
export const STOCK_STATUSES = ['untracked', 'out', 'low', 'in'] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/**
 * Tells where a variant's stock stands: `out` at zero, `low` at or below its alert level,
 * `in` above it, and `untracked` when stock is not counted for it.
 *
 * @param available - Units available.
 * @param variant - Whether stock is counted, and the variant's low-stock alert level.
 * @param variant.trackQuantity - Whether stock is counted.
 * @param variant.lowStockThreshold - The alert level.
 * @returns The status.
 */
export function calculateStockStatus(
  available: number,
  variant: { readonly trackQuantity: boolean; readonly lowStockThreshold: number },
): StockStatus {
  if (!variant.trackQuantity) return 'untracked';
  if (available <= 0) return 'out';
  return available <= variant.lowStockThreshold ? 'low' : 'in';
}
