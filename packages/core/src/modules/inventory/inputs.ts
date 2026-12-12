/**
 * The shapes inventory services accept (P2-07), validated with Zod.
 * @module inventory
 */
import { z } from 'zod';
import { MARKET_COUNTRY_CODES, type MarketCountry } from '../stores/index.ts';
import {
  ADJUSTMENT_REASONS,
  FULFILMENT_RULES,
  INVENTORY_LIMITS,
  LOCATION_KINDS,
  TRANSFER_REASONS,
} from './rules.ts';

/**
 * A short optional text: trimmed, and empty means none.
 *
 * @param max - Its longest length.
 * @returns The schema, giving the text or `null`.
 */
function createOptionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value?.length ? value : null));
}

export const LOCATION_INPUT = z.object({
  name: z.string().trim().min(1).max(INVENTORY_LIMITS.nameLength),
  kind: z.enum(LOCATION_KINDS),
  operatorName: createOptionalText(INVENTORY_LIMITS.nameLength),
  addressLine: createOptionalText(INVENTORY_LIMITS.addressLength),
  city: createOptionalText(INVENTORY_LIMITS.nameLength),
  country: z.enum(MARKET_COUNTRY_CODES as [MarketCountry, ...MarketCountry[]]),
  phone: createOptionalText(40),
  capacityUnits: z
    .number()
    .int()
    .min(1)
    .max(INVENTORY_LIMITS.capacityUnits)
    .nullish()
    .transform((value) => value ?? null),
});
export type LocationInput = z.input<typeof LOCATION_INPUT>;

export const LOCATION_LINK_INPUT = z.object({
  fulfilsOnline: z.boolean().optional(),
  pickup: z.boolean().optional(),
  enabled: z.boolean().optional(),
});
export type LocationLinkInput = z.input<typeof LOCATION_LINK_INPUT>;

export const STORE_INVENTORY_SETTINGS_INPUT = z.object({
  fulfilmentRule: z.enum(FULFILMENT_RULES),
  protectOtherStores: z.boolean(),
});
export type StoreInventorySettingsInput = z.input<typeof STORE_INVENTORY_SETTINGS_INPUT>;

/** A quantity of one variant. */
const QUANTITY = z.number().int().min(1).max(INVENTORY_LIMITS.quantity);

export const ADJUSTMENT_INPUT = z.object({
  locationId: z.uuid(),
  variantId: z.uuid(),
  delta: z
    .number()
    .int()
    .min(-INVENTORY_LIMITS.quantity)
    .max(INVENTORY_LIMITS.quantity)
    .refine((delta) => delta !== 0),
  reason: z.enum(ADJUSTMENT_REASONS),
  note: createOptionalText(INVENTORY_LIMITS.noteLength),
});
export type AdjustmentInput = z.input<typeof ADJUSTMENT_INPUT>;

/** A counted quantity to set (P2-10 imports). */
export const COUNT_INPUT = z.object({
  locationId: z.uuid(),
  variantId: z.uuid(),
  onHand: z.number().int().min(0).max(INVENTORY_LIMITS.quantity),
  reason: z.enum(ADJUSTMENT_REASONS).default('count'),
  note: createOptionalText(INVENTORY_LIMITS.noteLength),
});
export type CountInput = z.input<typeof COUNT_INPUT>;

export const TRANSFER_INPUT = z
  .object({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    fromStoreId: z.uuid(),
    toStoreId: z.uuid(),
    reason: z.enum(TRANSFER_REASONS),
    note: createOptionalText(INVENTORY_LIMITS.noteLength),
    carrier: createOptionalText(INVENTORY_LIMITS.nameLength),
    trackingNumber: createOptionalText(INVENTORY_LIMITS.nameLength),
    expectedOn: z.iso
      .date()
      .nullish()
      .transform((value) => value ?? null),
    lines: z
      .array(z.object({ variantId: z.uuid(), quantity: QUANTITY }))
      .min(1)
      .max(INVENTORY_LIMITS.transferLines)
      .refine(
        (lines) => new Set(lines.map((line) => line.variantId)).size === lines.length,
        'duplicate',
      ),
  })
  .refine(
    (input) => input.fromLocationId !== input.toLocationId || input.fromStoreId !== input.toStoreId,
    { path: ['toLocationId'], error: 'same' },
  );
export type TransferInput = z.input<typeof TRANSFER_INPUT>;
export type ParsedTransfer = z.output<typeof TRANSFER_INPUT>;

export const IDS = z.array(z.uuid()).min(1).max(250);
