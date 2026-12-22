/**
 * The country registry's regions (P4-03a): each Arab country's first-level regions (ISO
 * 3166-2) with Arabic and English names, generated from CLDR by `pnpm regions` into
 * `country-regions.json`. Shipping zones (P4-03c) and checkout addresses (P4-05) choose from
 * them; no free text.
 * @module stores
 */
import countryRegions from './country-regions.json' with { type: 'json' };
import type { MarketCountry } from './catalog.ts';

/** A country's region. */
export interface CountryRegion {
  /** ISO 3166-2, e.g. `JO-AM`. */
  readonly code: string;
  readonly ar: string;
  readonly en: string;
}

const REGIONS: Readonly<Record<string, readonly CountryRegion[]>> = countryRegions.regions;

/** The Arab markets: the countries with regions. */
export const ARAB_MARKET_COUNTRIES = Object.keys(REGIONS) as MarketCountry[];

/** Every region by its code. */
const REGION_BY_CODE = new Map(
  Object.values(REGIONS).flatMap((regions) => regions.map((region) => [region.code, region])),
);

/**
 * Lists a country's regions, sorted by English name.
 *
 * @param country - ISO 3166-1 alpha-2.
 * @returns Its regions; none for a country outside the Arab world.
 */
export function listCountryRegions(country: string): readonly CountryRegion[] {
  return REGIONS[country] ?? [];
}

/**
 * Tells whether a code is one of a country's regions.
 *
 * @param country - ISO 3166-1 alpha-2.
 * @param code - ISO 3166-2.
 * @returns Whether it is.
 */
export function isCountryRegion(country: string, code: string): boolean {
  return code.startsWith(`${country}-`) && REGION_BY_CODE.has(code);
}

/**
 * Reads a region's name in a language.
 *
 * @param code - ISO 3166-2.
 * @param locale - `ar` or `en`.
 * @returns The name, or `null` for an unknown code.
 */
export function readRegionName(code: string, locale: 'ar' | 'en'): string | null {
  return REGION_BY_CODE.get(code)?.[locale] ?? null;
}
