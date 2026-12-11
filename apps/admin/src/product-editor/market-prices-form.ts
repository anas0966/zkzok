/**
 * The prices-by-market tab's form (Figma 18c): for each of the store's other markets, either
 * the store price or fixed prices per variant in that market's currency. Pure functions: the
 * saved prices to the form, and the form to the API input with its problems.
 * @module admin
 */
import { MARKET_COUNTRIES, type MarketCountry } from '@zkzok/core/stores/catalog';
import type { MarketPriceInput, MarketPriceRecord, ProductRecord } from '../products-api.ts';
import {
  formatOptionalAmount,
  parseOptionalAmount,
  type ProductFormError,
  type ProductFormErrors,
} from './form.ts';

/** One variant's fixed price in a market, as typed. */
export interface MarketPriceRowForm {
  readonly price: string;
  readonly compareAt: string;
}

/** One market: the store price, or fixed prices by variant id. */
export interface MarketForm {
  readonly fixed: boolean;
  readonly prices: Readonly<Record<string, MarketPriceRowForm>>;
}

/** Every other market of the store, by country. */
export type MarketPricesForm = Readonly<Partial<Record<MarketCountry, MarketForm>>>;

/**
 * Turns a product's saved prices into the form: a market with any saved price is fixed.
 *
 * @param product - The product, for its variants and prices.
 * @param markets - The store's other markets (the primary market uses the store price).
 * @returns The form.
 * @see convertMarketPricesFormToInput - the way back.
 */
export function convertMarketPricesToForm(
  product: Pick<ProductRecord, 'variants'> & {
    readonly marketPrices: readonly MarketPriceRecord[];
  },
  markets: readonly MarketCountry[],
): MarketPricesForm {
  return Object.fromEntries(
    markets.map((market) => {
      const currency = MARKET_COUNTRIES[market];
      const saved = product.marketPrices.filter((price) => price.market === market);
      const prices = Object.fromEntries(
        product.variants.map((variant) => {
          const price = saved.find((candidate) => candidate.variantId === variant.id);
          return [
            variant.id,
            {
              price: formatOptionalAmount(price?.priceMinor ?? null, currency),
              compareAt: formatOptionalAmount(price?.compareAtPriceMinor ?? null, currency),
            },
          ];
        }),
      );
      return [market, { fixed: saved.length > 0, prices }];
    }),
  );
}

/**
 * Checks the form and turns it into the API input: every variant of a fixed market needs a
 * price in that market's currency (its digits, ISO 4217), and a compare-at price above it.
 *
 * @param form - The form.
 * @param product - The product, for its variants.
 * @returns The input, or the problems by `<market>.<variantId>.<price|compareAt>`.
 * @see convertMarketPricesToForm - the way out.
 */
export function convertMarketPricesFormToInput(
  form: MarketPricesForm,
  product: Pick<ProductRecord, 'variants'>,
): { readonly input: MarketPriceInput[] } | { readonly errors: ProductFormErrors } {
  const input: MarketPriceInput[] = [];
  const errors: Record<string, ProductFormError> = {};
  for (const [market, entry] of Object.entries(form) as [MarketCountry, MarketForm][]) {
    if (!entry.fixed) continue;
    const currency = MARKET_COUNTRIES[market];
    for (const variant of product.variants) {
      const row = entry.prices[variant.id] ?? { price: '', compareAt: '' };
      const field = `${market}.${variant.id}`;
      const price = parseOptionalAmount(row.price, currency);
      const compareAt = parseOptionalAmount(row.compareAt, currency);
      if (price === null) errors[`${field}.price`] = 'required';
      if (price === undefined) errors[`${field}.price`] = 'amount';
      if (compareAt === undefined) errors[`${field}.compareAt`] = 'amount';
      if (typeof price !== 'number' || compareAt === undefined) continue;
      if (compareAt !== null && compareAt <= price) {
        errors[`${field}.compareAt`] = 'compareAt';
        continue;
      }
      input.push({
        variantId: variant.id,
        market,
        priceMinor: price,
        compareAtPriceMinor: compareAt,
      });
    }
  }
  return Object.keys(errors).length > 0 ? { errors } : { input };
}
