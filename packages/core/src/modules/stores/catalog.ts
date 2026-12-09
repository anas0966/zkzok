/**
 * Closed lists the setup wizard offers (screens 03–05): industries, selling stages,
 * storefront languages, currencies, market countries and plans. Pure and dependency-free,
 * so the admin shows exactly what the server accepts.
 * @module stores
 */

/** Industries on screen 03; the admin translates each as `setup.industry.<id>`. */
export const INDUSTRIES = ['fashion', 'electronics', 'home', 'beauty', 'food', 'other'] as const;
export type Industry = (typeof INDUSTRIES)[number];

/** "Are you already selling?" on screen 03. */
export const SELLING_STAGES = ['starting', 'online', 'physical', 'both'] as const;
export type SellingStage = (typeof SELLING_STAGES)[number];

/** Storefront languages the platform can serve today (more with storefront translations). */
export const STOREFRONT_LANGUAGES = ['ar', 'en'] as const;
export type StorefrontLanguage = (typeof STOREFRONT_LANGUAGES)[number];

/** Currencies a store can sell in (ISO 4217). */
export const STORE_CURRENCIES = [
  'USD',
  'EUR',
  'GBP',
  'JOD',
  'SAR',
  'AED',
  'KWD',
  'QAR',
  'BHD',
  'OMR',
  'EGP',
  'IQD',
  'MAD',
] as const;
export type StoreCurrency = (typeof STORE_CURRENCIES)[number];

/** Countries a store can sell to (ISO 3166-1 alpha-2), with the currency each uses. */
export const MARKET_COUNTRIES = {
  JO: 'JOD',
  SA: 'SAR',
  AE: 'AED',
  KW: 'KWD',
  QA: 'QAR',
  BH: 'BHD',
  OM: 'OMR',
  EG: 'EGP',
  IQ: 'IQD',
  MA: 'MAD',
  PS: 'JOD',
  LB: 'USD',
  US: 'USD',
  GB: 'GBP',
  DE: 'EUR',
  FR: 'EUR',
} as const satisfies Record<string, StoreCurrency>;
export type MarketCountry = keyof typeof MARKET_COUNTRIES;

/** Country codes in display order. */
export const MARKET_COUNTRY_CODES = Object.keys(MARKET_COUNTRIES) as MarketCountry[];

/** Free days before the first charge (screen 05). */
export const TRIAL_DAYS = 14;

/** Discount on yearly billing, in percent (screen 05 "Save 20%"). */
export const YEARLY_DISCOUNT_PERCENT = 20;

/** Plans on screen 05, priced in USD per month. Charging starts in phase 5. */
export const STORE_PLANS = [
  { id: 'basic', monthlyPriceUsd: 29, popular: false },
  { id: 'pro', monthlyPriceUsd: 79, popular: true },
  { id: 'advanced', monthlyPriceUsd: 299, popular: false },
] as const;
export type StorePlanId = (typeof STORE_PLANS)[number]['id'];

/** How a plan is billed. */
export const BILLING_INTERVALS = ['monthly', 'yearly'] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];

/**
 * Monthly price of a plan for a billing interval: yearly billing takes the discount.
 *
 * @param monthlyPriceUsd - The plan's monthly price.
 * @param interval - Monthly or yearly.
 * @returns USD per month, rounded to cents.
 */
export function calculateMonthlyPrice(monthlyPriceUsd: number, interval: BillingInterval): number {
  const factor = interval === 'yearly' ? 1 - YEARLY_DISCOUNT_PERCENT / 100 : 1;
  return Math.round(monthlyPriceUsd * factor * 100) / 100;
}

/** First guesses for screen 04 from the store's country. */
export interface MarketDefaults {
  readonly currencies: readonly StoreCurrency[];
  readonly defaultCurrency: StoreCurrency;
  readonly primaryMarket: MarketCountry;
}

/**
 * Suggests markets from the country chosen on screen 03: its currency first, then USD.
 *
 * @param country - The store's country.
 * @returns Currencies, default currency and primary market.
 */
export function suggestMarketDefaults(country: MarketCountry): MarketDefaults {
  const local = MARKET_COUNTRIES[country];
  const currencies = local === 'USD' ? (['USD'] as const) : ([local, 'USD'] as const);
  return { currencies, defaultCurrency: local, primaryMarket: country };
}
