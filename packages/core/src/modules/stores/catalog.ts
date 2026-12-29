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
  'DZD',
  'KMF',
  'DJF',
  'LYD',
  'MRU',
  'SOS',
  'SDG',
  'SYP',
  'TND',
  'YER',
] as const;
export type StoreCurrency = (typeof STORE_CURRENCIES)[number];

/**
 * Countries a store can sell to (ISO 3166-1 alpha-2), with the currency each uses: every Arab
 * country (P4-03a, owner's decision), then the others. The currency is the country's own in
 * CLDR, except Palestine (JOD, also legal tender there) and Lebanon (USD, the market's).
 */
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
  SY: 'SYP',
  DZ: 'DZD',
  TN: 'TND',
  LY: 'LYD',
  SD: 'SDG',
  YE: 'YER',
  MR: 'MRU',
  SO: 'SOS',
  DJ: 'DJF',
  KM: 'KMF',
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

/** Where a store stands (screens 07 and 08). */
export const STORE_STATUSES = ['setup', 'trial', 'active', 'archived'] as const;

/** One store status. */
export type StoreStatus = (typeof STORE_STATUSES)[number];

/** Why billing closed a store (P5-12). */
export const STORE_LOCK_REASONS = ['trialEnded', 'unpaid', 'cancelled', 'paused'] as const;

/** One reason. */
export type StoreLockReason = (typeof STORE_LOCK_REASONS)[number];

/** What a store's status depends on. */
export interface StoreStatusFacts {
  readonly setupStep: string;
  readonly trialEndsAt: Date | string | null;
  readonly archivedAt: Date | string | null;
}

/**
 * Tells where a store stands: archived, still in the setup wizard, in its free trial, or
 * active (charging starts in phase 5; until then a finished trial reads as active).
 *
 * @param store - Setup step, trial end and archive date.
 * @param now - The current time.
 * @returns The status.
 * @see calculateNextRenewal - its next charge.
 */
export function readStoreStatus(store: StoreStatusFacts, now: Date = new Date()): StoreStatus {
  if (store.archivedAt !== null) return 'archived';
  if (store.setupStep !== 'done') return 'setup';
  if (store.trialEndsAt !== null && new Date(store.trialEndsAt).getTime() > now.getTime()) {
    return 'trial';
  }
  return 'active';
}

/**
 * Finds a store's next charge: the trial's end while it lasts, then every month or year
 * from that day.
 *
 * @param trialEndsAt - When the free trial ends (or ended).
 * @param interval - Monthly or yearly billing.
 * @param now - The current time.
 * @returns The next charge date, or `null` when the store has no plan yet.
 * @see readStoreStatus - whether it is still in trial.
 */
export function calculateNextRenewal(
  trialEndsAt: Date | string | null,
  interval: BillingInterval | null,
  now: Date = new Date(),
): Date | null {
  if (trialEndsAt === null || interval === null) return null;
  const start = new Date(trialEndsAt);
  const step = interval === 'yearly' ? 12 : 1;
  let cycles = 0;
  let next = new Date(start);
  while (next.getTime() <= now.getTime()) {
    cycles += step;
    next = new Date(start);
    next.setUTCMonth(start.getUTCMonth() + cycles);
  }
  return next;
}
