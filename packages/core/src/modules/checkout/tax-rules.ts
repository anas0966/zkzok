/**
 * Tax rules (P4-03d, screen 43): a store's tax region per country (its tax's name, rate and
 * registration), the region's status, and the tax the checkout (P4-05) charges on an amount,
 * included in prices or added to them. Rates are in basis points (1600 is 16%); amounts are in
 * the currency's minor unit and the tax is rounded half up to it.
 * @module checkout
 */
import { MARKET_COUNTRY_CODES } from '../stores/catalog.ts';
import { parseDecimalUnits } from '../stores/money.ts';
import { CheckoutError } from './errors.ts';

/** The highest rate, in basis points (100%). */
export const MAX_TAX_RATE_BASIS_POINTS = 10_000;

/** The longest tax name ("VAT", "GST"). */
export const MAX_TAX_NAME_LENGTH = 20;

/** The longest registration number. */
export const MAX_TAX_REGISTRATION_LENGTH = 40;

/** A tax region as the dialog sends it. */
export interface TaxRegionInput {
  readonly country: string;
  readonly taxName: string;
  readonly rateBasisPoints: number;
  readonly registrationNumber?: string | null | undefined;
}

/** A checked tax region. */
export interface TaxRegionRule {
  readonly country: string;
  readonly taxName: string;
  readonly rateBasisPoints: number;
  readonly registrationNumber: string | null;
}

/** Whether a region collects: no tax, a rate waiting for a registration, or collecting. */
export type TaxRegionStatus = 'noTax' | 'needsRegistration' | 'collecting';

/**
 * Checks and normalizes a tax region (screen 43's dialog): a platform country, a tax name of 1
 * to 20 characters, a rate from 0 to 100%, and an optional registration number.
 *
 * @param input - The region as sent.
 * @returns The checked region.
 * @throws CheckoutError `VALIDATION` naming the field (`country`, `taxName`,
 *   `rateBasisPoints`, `registrationNumber`).
 * @see describeTaxRegionStatus - what the region does with them.
 */
export function parseTaxRegionInput(input: TaxRegionInput): TaxRegionRule {
  const country = input.country.trim().toUpperCase();
  if (!(MARKET_COUNTRY_CODES as readonly string[]).includes(country)) {
    throw new CheckoutError('VALIDATION', 'country');
  }
  const taxName = input.taxName.trim();
  if (taxName.length === 0 || taxName.length > MAX_TAX_NAME_LENGTH) {
    throw new CheckoutError('VALIDATION', 'taxName');
  }
  const rate = input.rateBasisPoints;
  if (!Number.isInteger(rate) || rate < 0 || rate > MAX_TAX_RATE_BASIS_POINTS) {
    throw new CheckoutError('VALIDATION', 'rateBasisPoints');
  }
  const registrationNumber = input.registrationNumber?.trim() ?? '';
  if (registrationNumber.length > MAX_TAX_REGISTRATION_LENGTH) {
    throw new CheckoutError('VALIDATION', 'registrationNumber');
  }
  return {
    country,
    taxName,
    rateBasisPoints: rate,
    registrationNumber: registrationNumber === '' ? null : registrationNumber,
  };
}

/**
 * Reads a typed percent ("16", "7.75", "١٥٫٥") in basis points: up to two decimals, 0 to 100.
 *
 * @param text - The percent as typed.
 * @returns The basis points, or `null` when not a valid percent.
 * @see parseDecimalUnits - the decimal reading.
 */
export function parsePercentToBasisPoints(text: string): number | null {
  return parseDecimalUnits(text, 2, MAX_TAX_RATE_BASIS_POINTS);
}

/**
 * Tells whether a region collects: a 0% rate collects nothing, and a rate collects only with
 * the store's registration number there.
 *
 * @param region - The region's rate and registration.
 * @returns The status.
 */
export function describeTaxRegionStatus(
  region: Pick<TaxRegionRule, 'rateBasisPoints' | 'registrationNumber'>,
): TaxRegionStatus {
  if (region.rateBasisPoints === 0) return 'noTax';
  return region.registrationNumber ? 'collecting' : 'needsRegistration';
}

/**
 * Picks the tax region an order's country is charged in, if it collects.
 *
 * @param regions - The store's tax regions.
 * @param country - The order's country.
 * @returns The region, or `null` when no tax is collected there.
 * @see calculateTaxAmount - the tax on an amount.
 */
export function selectTaxRegion<Region extends TaxRegionRule>(
  regions: readonly Region[],
  country: string,
): Region | null {
  const region = regions.find((candidate) => candidate.country === country);
  return region && describeTaxRegionStatus(region) === 'collecting' ? region : null;
}

/**
 * Finds the tax on an amount: the part of it that is tax when prices include it
 * (`amount × rate ÷ (100% + rate)`), else the tax added to it (`amount × rate`). Rounded half
 * up to the smallest unit, exactly (in big integers).
 *
 * @param input - The amount, the rate and whether the amount includes the tax.
 * @param input.amount - In minor units.
 * @param input.rateBasisPoints - The rate.
 * @param input.included - Whether the amount includes the tax.
 * @returns The tax in minor units.
 */
export function calculateTaxAmount(input: {
  readonly amount: number;
  readonly rateBasisPoints: number;
  readonly included: boolean;
}): number {
  const amount = BigInt(input.amount);
  const rate = BigInt(input.rateBasisPoints);
  const divisor = input.included ? 10_000n + rate : 10_000n;
  return Number((2n * amount * rate + divisor) / (2n * divisor));
}
