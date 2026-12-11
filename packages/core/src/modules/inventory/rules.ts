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
  AdjustmentReason | 'transfer_out' | 'transfer_in' | 'transfer_cancelled';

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
