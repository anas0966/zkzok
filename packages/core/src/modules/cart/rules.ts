/**
 * Cart rules (P4-04): the cart's random token and the fingerprint kept of it, the quantity a
 * line may hold, its lines priced from the catalog's read (never from the browser), and how
 * far the cart is from the store's free shipping. Amounts are in minor units (ADR-0016).
 * @module cart
 */
import { createHash, randomBytes } from 'node:crypto';
import type { StorefrontCartVariant } from '../online-store/index.ts';
import { selectShippingZone, type ShippingZoneRule } from '../shipping/rules.ts';

/** The most lines a cart holds. */
export const MAX_CART_LINES = 50;

/** The most units of one variant in a cart. */
export const MAX_LINE_QUANTITY = 99;

/** The longest order note. */
export const MAX_CART_NOTE_LENGTH = 500;

/** Days a cart lives after its last change. */
export const CART_LIFETIME_DAYS = 30;

/** A token's shape: 32 random bytes in base64url. */
const CART_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

/** An amount of money. */
export interface CartMoney {
  readonly amountMinor: number;
  readonly currency: string;
}

/** A line as the cart keeps it. */
export interface CartLineRow {
  readonly variantId: string;
  readonly quantity: number;
}

/** A line priced for the shopper. */
export interface PricedCartLine extends Omit<StorefrontCartVariant, 'id' | 'availableUnits'> {
  readonly variantId: string;
  /** The units counted: the kept quantity, down to what is on sale. */
  readonly quantity: number;
  /** The most units the shopper may hold now (0 when sold out). */
  readonly maxQuantity: number;
  /** `null` for a line sold out: shown, not counted. */
  readonly lineTotal: CartMoney | null;
  /** Whether its units are counted, so an order reserves them (P4-05). */
  readonly countsStock: boolean;
}

/**
 * Makes a new cart token: 32 random bytes, 256 bits, in base64url.
 *
 * @returns The token, given to the shopper once.
 * @see hashCartToken - what is kept of it.
 */
export function createCartToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Takes a cart token's fingerprint (SHA-256), the only thing the database keeps of it.
 *
 * @param token - The token.
 * @returns The fingerprint in hex.
 */
export function hashCartToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Tells whether a token has the shape this cart gives, before looking it up.
 *
 * @param token - The token sent.
 * @returns Whether it could be one.
 */
export function isCartTokenShaped(token: string): boolean {
  return CART_TOKEN_PATTERN.test(token);
}

/**
 * Brings a quantity within what a line may hold: the line's limit, and the units on sale for
 * a variant that counts them.
 *
 * @param requested - The quantity asked for.
 * @param availableUnits - The units on sale, or `null` when the variant does not count them.
 * @returns The quantity kept (0 when nothing is left).
 */
export function calculateLineQuantity(requested: number, availableUnits: number | null): number {
  return Math.max(0, Math.min(requested, MAX_LINE_QUANTITY, availableUnits ?? MAX_LINE_QUANTITY));
}

/**
 * Prices a cart's lines from the catalog's read: each line at its variant's price in the
 * shopper's market, its quantity within what is on sale. A variant no longer on sale is
 * reported missing; one sold out is shown and not counted.
 *
 * @param lines - The kept lines, in order.
 * @param variants - The catalog's read of their variants.
 * @param currency - The market's currency (for an empty cart's subtotal).
 * @returns The priced lines, the units counted, the subtotal, and the missing variants.
 * @see calculateLineQuantity - a line's quantity.
 */
export function calculateCartPrices(
  lines: readonly CartLineRow[],
  variants: readonly StorefrontCartVariant[],
  currency: string,
): {
  readonly lines: PricedCartLine[];
  readonly itemCount: number;
  readonly subtotal: CartMoney;
  readonly missingVariantIds: string[];
} {
  const byId = new Map(variants.map((variant) => [variant.id, variant]));
  const priced: PricedCartLine[] = [];
  const missingVariantIds: string[] = [];
  let itemCount = 0;
  let subtotalMinor = 0;
  for (const line of lines) {
    const variant = byId.get(line.variantId);
    if (!variant) {
      missingVariantIds.push(line.variantId);
      continue;
    }
    const { id, availableUnits, ...shown } = variant;
    const maxQuantity = variant.available
      ? calculateLineQuantity(MAX_LINE_QUANTITY, availableUnits)
      : 0;
    const quantity = maxQuantity === 0 ? line.quantity : Math.min(line.quantity, maxQuantity);
    const counted = maxQuantity > 0;
    const lineTotal = counted
      ? {
          amountMinor: variant.price.amount.amountMinor * quantity,
          currency: variant.price.amount.currency,
        }
      : null;
    if (lineTotal) {
      itemCount += quantity;
      subtotalMinor += lineTotal.amountMinor;
    }
    priced.push({
      ...shown,
      variantId: id,
      quantity,
      maxQuantity,
      lineTotal,
      countsStock: availableUnits !== null,
    });
  }
  return {
    lines: priced,
    itemCount,
    subtotal: { amountMinor: subtotalMinor, currency },
    missingVariantIds,
  };
}

/**
 * Tells how far a cart is from free shipping in the market's country: the lowest free rate
 * with an order-value condition, open to the whole zone. Shown only when the market pays in
 * the store's currency, the one shipping amounts are in.
 *
 * @param input - The store's zones, the market's country and currency, the store's currency
 *   and the cart's subtotal.
 * @param input.zones - The store's zones.
 * @param input.country - The market's country.
 * @param input.subtotalMinor - The cart's subtotal.
 * @param input.marketCurrency - The currency of the subtotal.
 * @param input.storeCurrency - The currency of shipping amounts.
 * @returns The threshold and what is left (0 once reached), or `null` when there is none.
 * @see selectShippingZone - the country's zone.
 */
export function calculateFreeShippingProgress(input: {
  readonly zones: readonly Pick<
    ShippingZoneRule,
    'countries' | 'regions' | 'restOfWorld' | 'rates'
  >[];
  readonly country: string;
  readonly subtotalMinor: number;
  readonly marketCurrency: string;
  readonly storeCurrency: string;
}): { readonly thresholdMinor: number; readonly remainingMinor: number } | null {
  if (input.marketCurrency !== input.storeCurrency) return null;
  const zone = selectShippingZone(input.zones, { country: input.country, region: null });
  const thresholds = (zone?.rates ?? []).flatMap((rate) =>
    rate.price === 0 && rate.minSubtotal !== null && rate.regions.length === 0
      ? [rate.minSubtotal]
      : [],
  );
  if (thresholds.length === 0) return null;
  const thresholdMinor = Math.min(...thresholds);
  return { thresholdMinor, remainingMinor: Math.max(0, thresholdMinor - input.subtotalMinor) };
}
