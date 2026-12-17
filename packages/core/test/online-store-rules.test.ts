// The online store's pure rules (docs/tasks/P3-03-public-store-reads.md): prices in a
// market without mixing currencies, sales, availability, and texts with the store's fallback.
import { describe, expect, it } from 'vitest';
import {
  chooseVariantPrices,
  isVariantAvailable,
  translateProductTexts,
  chooseStorefrontMarket,
  calculatePriceRange,
} from '../src/modules/online-store/index.ts';
import type { PublicStore } from '../src/modules/stores/index.ts';

const variants = [
  { id: 'a', priceMinor: 1_000, compareAtPriceMinor: 900 },
  { id: 'b', priceMinor: 2_000, compareAtPriceMinor: 2_500 },
];

describe('chooseVariantPrices', () => {
  it('uses the store price for all when any variant has no fixed market price', () => {
    const prices = chooseVariantPrices(
      variants,
      [
        {
          variantId: 'a',
          market: 'SA',
          currency: 'SAR',
          priceMinor: 40,
          compareAtPriceMinor: null,
        },
      ],
      'JOD',
    );
    expect(prices.get('a')).toEqual({
      amount: { amountMinor: 1_000, currency: 'JOD' },
      compareAt: null,
    });
    expect(prices.get('b')?.compareAt).toEqual({ amountMinor: 2_500, currency: 'JOD' });
  });

  it('uses the market’s prices when every variant has one', () => {
    const prices = chooseVariantPrices(
      variants,
      variants.map((variant) => ({
        variantId: variant.id,
        market: 'SA' as const,
        currency: 'SAR' as const,
        priceMinor: variant.priceMinor * 5,
        compareAtPriceMinor: null,
      })),
      'JOD',
    );
    expect([...prices.values()].map((price) => price.amount)).toEqual([
      { amountMinor: 5_000, currency: 'SAR' },
      { amountMinor: 10_000, currency: 'SAR' },
    ]);
  });
});

describe('calculatePriceRange and availability', () => {
  it('summarizes from the lowest price, and nothing without variants', () => {
    const prices = [...chooseVariantPrices(variants, [], 'JOD').values()].reverse();
    expect(calculatePriceRange(prices)).toEqual({
      min: { amountMinor: 1_000, currency: 'JOD' },
      max: { amountMinor: 2_000, currency: 'JOD' },
      compareAt: null,
    });
    expect(calculatePriceRange([])).toBeNull();
  });

  it('sells untracked variants and those that sell when out, else only with stock', () => {
    const tracked = { trackQuantity: true, continueSellingWhenOutOfStock: false };
    expect(isVariantAvailable(tracked, 0)).toBe(false);
    expect(isVariantAvailable(tracked, 1)).toBe(true);
    expect(isVariantAvailable({ ...tracked, trackQuantity: false }, 0)).toBe(true);
    expect(isVariantAvailable({ ...tracked, continueSellingWhenOutOfStock: true }, 0)).toBe(true);
  });
});

describe('texts and markets', () => {
  it('falls back to the store’s text for each missing or empty translation', () => {
    const own = {
      title: 'قميص',
      descriptionHtml: '<p>كتان</p>',
      seoTitle: null,
      seoDescription: 'وصف',
    };
    expect(translateProductTexts(own, { title: 'Shirt', descriptionHtml: '' })).toEqual({
      ...own,
      title: 'Shirt',
    });
    expect(translateProductTexts(own, undefined)).toEqual(own);
  });

  it('refuses a store without markets', () => {
    const store = { markets: [] } as unknown as PublicStore;
    expect(() => chooseStorefrontMarket(store, 'SA')).toThrow(/market/u);
  });
});
