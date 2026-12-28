// Cart rules (docs/tasks/P4-04-cart.md, P4-04a): the cart's token and its fingerprint, the
// quantity a line may hold, its lines priced from the catalog, and how far the cart is from
// free shipping.
import { describe, expect, it } from 'vitest';
import {
  MAX_LINE_QUANTITY,
  calculateFreeShippingProgress,
  calculateLineQuantity,
  createCartToken,
  hashCartToken,
  isCartTokenShaped,
  calculateCartPrices,
} from '../src/modules/cart/rules.ts';
import { parseShippingZoneInput } from '../src/modules/shipping/rules.ts';

describe('cart tokens', () => {
  it('makes a long random token, and keeps only its fingerprint', () => {
    const token = createCartToken();
    expect(isCartTokenShaped(token)).toBe(true);
    expect(createCartToken()).not.toBe(token);
    expect(hashCartToken(token)).toMatch(/^[0-9a-f]{64}$/u);
    expect(hashCartToken(token)).toBe(hashCartToken(token));
    expect(hashCartToken(token)).not.toContain(token);
  });

  it('refuses a token of another shape', () => {
    for (const token of ['', 'short', `${createCartToken()}x`, 'a'.repeat(42) + '!']) {
      expect(isCartTokenShaped(token)).toBe(false);
    }
  });
});

describe('calculateLineQuantity', () => {
  it('keeps a quantity within the units on sale and the line’s limit', () => {
    expect(calculateLineQuantity(3, 10)).toBe(3);
    expect(calculateLineQuantity(3, 2)).toBe(2);
    expect(calculateLineQuantity(500, null)).toBe(MAX_LINE_QUANTITY);
    expect(calculateLineQuantity(2, 0)).toBe(0);
  });
});

/**
 * Builds a variant as the catalog reads it for a cart.
 *
 * @param id - Its id.
 * @param amountMinor - Its price.
 * @param change - What the test changes.
 * @returns The variant.
 */
function buildVariant(id: string, amountMinor: number, change: Record<string, unknown> = {}) {
  return {
    id,
    productId: `product-${id}`,
    productHandle: `handle-${id}`,
    productTitle: `Product ${id}`,
    title: 'Blue / M',
    image: null,
    price: { amount: { amountMinor, currency: 'JOD' as const }, compareAt: null },
    available: true,
    availableUnits: null,
    weightGrams: null,
    ...change,
  };
}

describe('calculateCartPrices', () => {
  it('prices the lines from the catalog, leaving out what is gone and what sold out', () => {
    const priced = calculateCartPrices(
      [
        { variantId: 'a', quantity: 2 },
        { variantId: 'gone', quantity: 1 },
        { variantId: 'b', quantity: 5 },
        { variantId: 'c', quantity: 1 },
      ],
      [
        buildVariant('a', 25_000),
        buildVariant('b', 10_000, { availableUnits: 3 }),
        buildVariant('c', 9_000, { available: false, availableUnits: 0 }),
      ],
      'JOD',
    );
    expect(priced.missingVariantIds).toEqual(['gone']);
    expect(
      priced.lines.map((line) => [line.variantId, line.quantity, line.maxQuantity, line.lineTotal]),
    ).toEqual([
      ['a', 2, MAX_LINE_QUANTITY, { amountMinor: 50_000, currency: 'JOD' }],
      // More than the units on sale: shown at what is left.
      ['b', 3, 3, { amountMinor: 30_000, currency: 'JOD' }],
      // Sold out: shown, not counted.
      ['c', 1, 0, null],
    ]);
    expect(priced.itemCount).toBe(5);
    expect(priced.subtotal).toEqual({ amountMinor: 80_000, currency: 'JOD' });
  });
});

describe('calculateFreeShippingProgress', () => {
  const zones = [
    parseShippingZoneInput({
      name: 'Jordan',
      countries: ['JO'],
      rates: [
        { name: 'Standard', price: 3_000 },
        { name: 'Amman free', price: 0, minSubtotal: 30_000, regions: ['JO-AM'] },
        { name: 'Free', price: 0, minSubtotal: 50_000 },
      ],
    }),
  ];

  it('tells how much is left before the lowest free rate of the market’s country', () => {
    expect(
      calculateFreeShippingProgress({
        zones,
        country: 'JO',
        subtotalMinor: 49_000,
        marketCurrency: 'JOD',
        storeCurrency: 'JOD',
      }),
    ).toEqual({ thresholdMinor: 50_000, remainingMinor: 1_000 });
    expect(
      calculateFreeShippingProgress({
        zones,
        country: 'JO',
        subtotalMinor: 60_000,
        marketCurrency: 'JOD',
        storeCurrency: 'JOD',
      }),
    ).toEqual({ thresholdMinor: 50_000, remainingMinor: 0 });
  });

  it('shows nothing without a free rate, another currency, or a zone', () => {
    const base = { zones, subtotalMinor: 1, marketCurrency: 'JOD', storeCurrency: 'JOD' } as const;
    expect(calculateFreeShippingProgress({ ...base, country: 'SA' })).toBeNull();
    expect(
      calculateFreeShippingProgress({ ...base, country: 'JO', marketCurrency: 'SAR' }),
    ).toBeNull();
  });
});
