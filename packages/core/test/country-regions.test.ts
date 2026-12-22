// The country registry (docs/tasks/P4-03-sales-settings.md, P4-03a): every Arab country is a
// market with its currency, ISO 4217 minor digits, and its regions (ISO 3166-2) named in
// Arabic and English, from CLDR.
import { describe, expect, it } from 'vitest';
import {
  CURRENCY_MINOR_DIGITS,
  MARKET_COUNTRIES,
  STORE_CURRENCIES,
} from '../src/modules/stores/index.ts';
import {
  ARAB_MARKET_COUNTRIES,
  isCountryRegion,
  listCountryRegions,
  readRegionName,
} from '../src/modules/stores/regions.ts';

describe('the country registry', () => {
  it('sells to every Arab country, in a currency the store can hold', () => {
    expect(ARAB_MARKET_COUNTRIES).toHaveLength(22);
    for (const country of ARAB_MARKET_COUNTRIES) {
      const currency = MARKET_COUNTRIES[country];
      expect(STORE_CURRENCIES, country).toContain(currency);
      expect([0, 2, 3], currency).toContain(CURRENCY_MINOR_DIGITS[currency]);
    }
    expect(MARKET_COUNTRIES.SY).toBe('SYP');
    expect(CURRENCY_MINOR_DIGITS.SYP).toBe(2);
    expect(CURRENCY_MINOR_DIGITS.TND).toBe(3);
    expect(CURRENCY_MINOR_DIGITS.KMF).toBe(0);
  });

  it('names every Arab country’s regions in both languages', () => {
    for (const country of ARAB_MARKET_COUNTRIES) {
      const regions = listCountryRegions(country);
      expect(regions.length, country).toBeGreaterThan(0);
      for (const region of regions) {
        expect(region.code.startsWith(`${country}-`), region.code).toBe(true);
        expect(region.ar && region.en, region.code).toBeTruthy();
      }
    }
    expect(listCountryRegions('JO')).toHaveLength(12);
    // Kurdistan's governorates, not the region that groups them.
    expect(isCountryRegion('IQ', 'IQ-AR')).toBe(true);
    expect(isCountryRegion('IQ', 'IQ-KR')).toBe(false);
    expect(readRegionName('JO-AQ', 'ar')).toBe('العقبة');
    expect(readRegionName('JO-AQ', 'en')).toBe('Aqaba');
  });

  it('has no regions for markets outside the Arab world, and refuses unknown codes', () => {
    expect(listCountryRegions('US')).toEqual([]);
    expect(isCountryRegion('JO', 'SA-01')).toBe(false);
    expect(isCountryRegion('JO', 'JO-XX')).toBe(false);
    expect(readRegionName('JO-XX', 'ar')).toBeNull();
  });
});
