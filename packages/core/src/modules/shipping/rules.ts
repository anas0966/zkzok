/**
 * Shipping rules (P4-03c, screens 42 and 121): a zone's input is checked and normalized, two
 * zones never cover the same destination, and the checkout (P4-05) picks the most precise
 * zone for an address and the rates its order may use. Amounts are in the store currency's
 * minor unit (ADR-0016).
 * @module shipping
 */
import { MARKET_COUNTRY_CODES } from '../stores/catalog.ts';
import { MAX_MINOR_AMOUNT } from '../stores/money.ts';
import { isCountryRegion } from '../stores/regions.ts';
import { ShippingError } from './errors.ts';

/** The most zones a store has (screen 42). */
export const MAX_SHIPPING_ZONES = 50;

/** The most rates a zone has (screen 121). */
export const MAX_ZONE_RATES = 20;

/** The longest zone or rate name. */
export const MAX_SHIPPING_NAME_LENGTH = 60;

/** The longest delivery estimate, in days. */
export const MAX_DELIVERY_DAYS = 60;

/** A rate as the editor sends it (screen 121). */
export interface ShippingRateInput {
  readonly name: string;
  readonly minDays?: number | null | undefined;
  readonly maxDays?: number | null | undefined;
  /** In minor units; 0 is free shipping. */
  readonly price: number;
  /** The order's subtotal from which the rate applies ("Orders over $50"). */
  readonly minSubtotal?: number | null | undefined;
  /** The order's subtotal up to which it applies. */
  readonly maxSubtotal?: number | null | undefined;
  /** "Only in": regions of the zone; none means the whole zone. */
  readonly regions?: readonly string[] | null | undefined;
  /** The last order time for the estimate ("order by 2 PM"), `HH:MM`. */
  readonly cutoff?: string | null | undefined;
  /** Whether cash on delivery may go with this rate (on by default). */
  readonly codAllowed?: boolean | null | undefined;
}

/** A zone as the editor sends it (screen 121). */
export interface ShippingZoneInput {
  readonly name: string;
  /** Country codes; a country without any of its regions below is covered whole. */
  readonly countries: readonly string[];
  /** ISO 3166-2 codes of some regions of the countries above. */
  readonly regions?: readonly string[] | null | undefined;
  /** The zone of every platform country no other zone covers (no countries of its own). */
  readonly restOfWorld?: boolean | null | undefined;
  readonly codEnabled?: boolean | null | undefined;
  /** In minor units. */
  readonly codFee?: number | null | undefined;
  readonly rates: readonly ShippingRateInput[];
}

/** A checked rate. */
export interface ShippingRateRule {
  readonly name: string;
  readonly minDays: number | null;
  readonly maxDays: number | null;
  readonly price: number;
  readonly minSubtotal: number | null;
  readonly maxSubtotal: number | null;
  readonly regions: readonly string[];
  readonly cutoff: string | null;
  readonly codAllowed: boolean;
}

/** A checked zone. */
export interface ShippingZoneRule {
  readonly name: string;
  readonly countries: readonly string[];
  readonly regions: readonly string[];
  readonly restOfWorld: boolean;
  readonly codEnabled: boolean;
  readonly codFee: number;
  readonly rates: readonly ShippingRateRule[];
}

/** Where an order goes, for the checkout. */
export interface ShippingDestination {
  readonly country: string;
  readonly region: string | null;
}

/** `HH:MM` on a 24-hour clock. */
const CUTOFF_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

/**
 * Reads a name: trimmed, 1 to 60 characters.
 *
 * @param name - The typed name.
 * @param field - The field to name on refusal.
 * @returns The name.
 * @throws ShippingError `VALIDATION` on the field.
 */
function parseShippingName(name: string, field: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SHIPPING_NAME_LENGTH) {
    throw new ShippingError('VALIDATION', field);
  }
  return trimmed;
}

/**
 * Reads an optional amount in minor units: a whole number from 0 up to the largest accepted.
 *
 * @param amount - The amount, or `null`/`undefined` for none.
 * @param field - The field to name on refusal.
 * @returns The amount, or `null`.
 * @throws ShippingError `VALIDATION` on the field.
 */
function parseOptionalMinorAmount(amount: number | null | undefined, field: string): number | null {
  if (amount === null || amount === undefined) return null;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_MINOR_AMOUNT) {
    throw new ShippingError('VALIDATION', field);
  }
  return amount;
}

/**
 * Reads an optional number of days, 0 to 60.
 *
 * @param days - The days, or none.
 * @param field - The field to name on refusal.
 * @returns The days, or `null`.
 * @throws ShippingError `VALIDATION` on the field.
 */
function parseOptionalDays(days: number | null | undefined, field: string): number | null {
  if (days === null || days === undefined) return null;
  if (!Number.isInteger(days) || days < 0 || days > MAX_DELIVERY_DAYS) {
    throw new ShippingError('VALIDATION', field);
  }
  return days;
}

/**
 * Upper-cases codes and drops repeats, keeping their order.
 *
 * @param codes - The codes as sent.
 * @returns The distinct codes.
 */
function normalizeCodes(codes: readonly string[] | null | undefined): string[] {
  return [...new Set((codes ?? []).map((code) => code.trim().toUpperCase()))];
}

/**
 * Reads the country a region code belongs to (`JO-AM` → `JO`).
 *
 * @param region - The region code.
 * @returns The country code.
 */
function readRegionCountry(region: string): string {
  return region.split('-', 1)[0] ?? '';
}

/**
 * Tells whether a zone covers a region: its country is in the zone, whole or by this region.
 *
 * @param zone - The zone's countries and regions.
 * @param zone.countries - Its countries.
 * @param zone.regions - Its regions.
 * @param region - The region code.
 * @returns Whether the zone covers it.
 */
function isRegionCovered(
  zone: { readonly countries: readonly string[]; readonly regions: readonly string[] },
  region: string,
): boolean {
  const country = readRegionCountry(region);
  if (!zone.countries.includes(country)) return false;
  const split = zone.regions.some((code) => readRegionCountry(code) === country);
  return !split || zone.regions.includes(region);
}

/**
 * Checks one rate of a zone.
 *
 * @param rate - The rate as sent.
 * @param index - Its place, for the field names (`rates.1.price`).
 * @param zone - The zone's checked destinations.
 * @param zone.countries - Its countries.
 * @param zone.regions - Its regions.
 * @param zone.restOfWorld - Whether it is the rest of countries.
 * @returns The checked rate.
 * @throws ShippingError `VALIDATION` naming the rate's field.
 */
function parseShippingRate(
  rate: ShippingRateInput,
  index: number,
  zone: { countries: string[]; regions: string[]; restOfWorld: boolean },
): ShippingRateRule {
  const field = `rates.${String(index)}`;
  const minDays = parseOptionalDays(rate.minDays, `${field}.minDays`);
  const maxDays = parseOptionalDays(rate.maxDays, `${field}.maxDays`);
  if (minDays !== null && maxDays !== null && maxDays < minDays) {
    throw new ShippingError('VALIDATION', `${field}.maxDays`);
  }
  const price = parseOptionalMinorAmount(rate.price, `${field}.price`);
  if (price === null) throw new ShippingError('VALIDATION', `${field}.price`);
  const minSubtotal = parseOptionalMinorAmount(rate.minSubtotal, `${field}.minSubtotal`);
  const maxSubtotal = parseOptionalMinorAmount(rate.maxSubtotal, `${field}.maxSubtotal`);
  if (minSubtotal !== null && maxSubtotal !== null && maxSubtotal < minSubtotal) {
    throw new ShippingError('VALIDATION', `${field}.maxSubtotal`);
  }
  const regions = normalizeCodes(rate.regions);
  if (
    regions.length > 0 &&
    (zone.restOfWorld || !regions.every((region) => isRegionCovered(zone, region)))
  ) {
    throw new ShippingError('VALIDATION', `${field}.regions`);
  }
  const cutoff = rate.cutoff?.trim() ?? '';
  if (cutoff !== '' && !CUTOFF_PATTERN.test(cutoff)) {
    throw new ShippingError('VALIDATION', `${field}.cutoff`);
  }
  return {
    name: parseShippingName(rate.name, `${field}.name`),
    minDays,
    maxDays,
    price,
    minSubtotal,
    maxSubtotal,
    regions,
    cutoff: cutoff === '' ? null : cutoff,
    codAllowed: rate.codAllowed ?? true,
  };
}

/**
 * Checks and normalizes a zone from the editor (screen 121): its name, its countries (of the
 * platform's) and regions (of those countries), its cash-on-delivery fee, and 1 to 20 rates.
 * A rest-of-countries zone has no countries of its own.
 *
 * @param input - The zone as sent.
 * @returns The checked zone.
 * @throws ShippingError `VALIDATION` naming the field (`name`, `countries`, `regions`,
 *   `codFee`, `rates`, `rates.1.price`…).
 * @see findShippingZoneOverlap - the check against the store's other zones.
 */
export function parseShippingZoneInput(input: ShippingZoneInput): ShippingZoneRule {
  const name = parseShippingName(input.name, 'name');
  const restOfWorld = input.restOfWorld ?? false;
  const countries = normalizeCodes(input.countries);
  const regions = normalizeCodes(input.regions);
  if (restOfWorld ? countries.length > 0 || regions.length > 0 : countries.length === 0) {
    throw new ShippingError('VALIDATION', 'countries');
  }
  const known = new Set<string>(MARKET_COUNTRY_CODES);
  if (!countries.every((country) => known.has(country))) {
    throw new ShippingError('VALIDATION', 'countries');
  }
  const regionsValid = regions.every((region) => {
    const country = readRegionCountry(region);
    return countries.includes(country) && isCountryRegion(country, region);
  });
  if (!regionsValid) throw new ShippingError('VALIDATION', 'regions');
  const codFee = parseOptionalMinorAmount(input.codFee ?? 0, 'codFee') ?? 0;
  if (input.rates.length === 0 || input.rates.length > MAX_ZONE_RATES) {
    throw new ShippingError('VALIDATION', 'rates');
  }
  const destinations = { countries, regions, restOfWorld };
  return {
    name,
    countries,
    regions,
    restOfWorld,
    codEnabled: input.codEnabled ?? false,
    codFee,
    rates: input.rates.map((rate, index) => parseShippingRate(rate, index, destinations)),
  };
}

/**
 * Finds a destination a zone would cover that another zone already does: a country both cover
 * whole or in part where either covers it whole, or a region both name. A country split by
 * regions between zones does not overlap.
 *
 * @param zone - The zone being saved.
 * @param others - The store's other zones.
 * @returns The first shared country or region code, or `null`.
 */
export function findShippingZoneOverlap(
  zone: Pick<ShippingZoneRule, 'countries' | 'regions'>,
  others: readonly Pick<ShippingZoneRule, 'countries' | 'regions'>[],
): string | null {
  for (const other of others) {
    for (const country of zone.countries) {
      if (!other.countries.includes(country)) continue;
      const mine = zone.regions.filter((region) => readRegionCountry(region) === country);
      const theirs = other.regions.filter((region) => readRegionCountry(region) === country);
      if (mine.length === 0 || theirs.length === 0) return country;
      const shared = mine.find((region) => theirs.includes(region));
      if (shared) return shared;
    }
  }
  return null;
}

/**
 * Picks the zone an order goes through: the one naming its region, else the one covering its
 * country whole, else the rest of countries.
 *
 * @param zones - The store's zones.
 * @param destination - The order's country and region.
 * @returns The zone, or `null` when the store does not ship there.
 * @see listAvailableShippingRates - the zone's rates for the order.
 */
export function selectShippingZone<
  Zone extends Pick<ShippingZoneRule, 'countries' | 'regions' | 'restOfWorld'>,
>(zones: readonly Zone[], destination: ShippingDestination): Zone | null {
  const { country, region } = destination;
  return (
    (region ? zones.find((zone) => zone.regions.includes(region)) : undefined) ??
    zones.find(
      (zone) =>
        zone.countries.includes(country) &&
        !zone.regions.some((code) => readRegionCountry(code) === country),
    ) ??
    zones.find((zone) => zone.restOfWorld) ??
    null
  );
}

/**
 * Lists a zone's rates an order may use: those limited to regions only in those regions, and
 * those with a subtotal condition only when the subtotal meets it.
 *
 * @param zone - The order's zone.
 * @param order - Its region and subtotal (in minor units).
 * @param order.region - The region, if known.
 * @param order.subtotal - The subtotal.
 * @returns The rates, in the zone's order.
 * @see selectShippingZone - the zone.
 */
export function listAvailableShippingRates<Rate extends ShippingRateRule>(
  zone: { readonly rates: readonly Rate[] },
  order: { readonly region: string | null; readonly subtotal: number },
): Rate[] {
  return zone.rates.filter(
    (rate) =>
      (rate.regions.length === 0 ||
        (order.region !== null && rate.regions.includes(order.region))) &&
      (rate.minSubtotal === null || order.subtotal >= rate.minSubtotal) &&
      (rate.maxSubtotal === null || order.subtotal <= rate.maxSubtotal),
  );
}
