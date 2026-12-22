/**
 * Money as integers in a currency's minor unit (ADR-0016): the digits of each store currency
 * (ISO 4217), and exact conversion between decimal text and minor units, with no floating
 * point. Pure and dependency-free, so the admin parses prices exactly as the server does.
 * @module stores
 */
import { formatNumber, type SupportedLocale } from '@zkzok/i18n';
import type { StoreCurrency } from './catalog.ts';

/** Minor-unit digits of each store currency (ISO 4217); a new currency must be added here. */
export const CURRENCY_MINOR_DIGITS = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  JOD: 3,
  SAR: 2,
  AED: 2,
  KWD: 3,
  QAR: 2,
  BHD: 3,
  OMR: 3,
  EGP: 2,
  IQD: 3,
  MAD: 2,
  DZD: 2,
  KMF: 0,
  DJF: 0,
  LYD: 3,
  MRU: 2,
  SOS: 2,
  SDG: 2,
  SYP: 2,
  TND: 3,
  YER: 2,
} as const satisfies Record<StoreCurrency, 0 | 2 | 3>;

/** The largest amount accepted anywhere, in minor units (far inside a safe integer). */
export const MAX_MINOR_AMOUNT = 1_000_000_000_000;

/** Arabic-Indic (U+0660…) and Extended Arabic-Indic (U+06F0…) digits, as typed on Arabic keyboards. */
const EASTERN_DIGITS = /[٠-٩۰-۹]/gu;

/**
 * Turns Arabic-Indic and Extended Arabic-Indic digits ("١٢٣", "۱۲۳") into Western ones, leaving
 * everything else as it is.
 *
 * @param text - Text as typed.
 * @returns The same text with Western digits.
 * @see parseDecimalUnits - numbers.
 * @see normalizePhoneNumber - phone numbers.
 */
export function convertEasternDigits(text: string): string {
  return text.replace(EASTERN_DIGITS, (digit) => String((digit.codePointAt(0) ?? 0) & 0xf));
}

/**
 * Reads a typed decimal ("12.5", "١٢٫٥") as an integer of its smallest unit, given how many
 * decimal digits that unit has (3 for grams typed in kilograms). Only plain decimals are
 * accepted: no sign, grouping, exponent, or more digits than allowed (refused, never rounded).
 *
 * @param text - The number as typed.
 * @param digits - Decimal digits of the smallest unit.
 * @param max - The largest value accepted, in the smallest unit.
 * @returns The integer, or `null` when not a valid number.
 * @see parseMinorUnits - for amounts of money.
 */
export function parseDecimalUnits(text: string, digits: number, max: number): number | null {
  const normalized = convertEasternDigits(text.trim()).replace('٫', '.');
  const match = /^(?<whole>\d*)(?:\.(?<fraction>\d+))?$/u.exec(normalized);
  const whole = match?.groups?.['whole'] ?? '';
  const fraction = match?.groups?.['fraction'] ?? '';
  if (!match || (whole === '' && fraction === '') || fraction.length > digits) return null;
  if (whole.length > 15) return null;
  const value = Number(whole || '0') * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  return value <= max ? value : null;
}

/**
 * Reads a typed amount ("12.5", "١٢٫٥") as an integer in the currency's minor unit, with no
 * more digits than the currency has.
 *
 * @param text - The amount as typed.
 * @param currency - Its currency.
 * @returns The amount in minor units, or `null` when not a valid amount.
 * @see formatMinorUnits - the way back.
 */
export function parseMinorUnits(text: string, currency: StoreCurrency): number | null {
  return parseDecimalUnits(text, CURRENCY_MINOR_DIGITS[currency], MAX_MINOR_AMOUNT);
}

/**
 * Writes an integer of a smallest unit as plain decimal text ("0.350" for 350 grams in kg).
 *
 * @param value - The integer (non-negative).
 * @param digits - Decimal digits of the smallest unit.
 * @returns The decimal text.
 * @see parseDecimalUnits - the way in.
 */
export function formatDecimalUnits(value: number, digits: number): string {
  const text = String(Math.trunc(value)).padStart(digits + 1, '0');
  return digits === 0 ? text : `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

/**
 * Writes an amount in minor units as plain decimal text with the currency's digits
 * ("12.50"), for inputs and exports; for display use `formatCurrency` from `@zkzok/i18n`.
 *
 * @param minor - The amount in minor units (a non-negative integer).
 * @param currency - Its currency.
 * @returns The decimal text.
 * @see parseMinorUnits - the way in.
 */
export function formatMinorUnits(minor: number, currency: StoreCurrency): string {
  return formatDecimalUnits(minor, CURRENCY_MINOR_DIGITS[currency]);
}

/**
 * Formats an amount in minor units for display (the admin's screens, the storefront's `money`
 * filter).
 *
 * @param locale - The language shown.
 * @param minor - The amount in minor units.
 * @param currency - Its currency (ISO 4217).
 * @returns E.g. "JOD 34.750" or "‏34.750 د.أ.‏".
 * @see formatMinorUnits - the plain decimal form, for inputs.
 */
export function formatMinorAmount(
  locale: SupportedLocale,
  minor: number,
  currency: StoreCurrency,
): string {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  return formatNumber(locale, Number(formatMinorUnits(minor, currency)), {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

/**
 * Formats a price, or a range when variants differ ("JOD 25.000 – JOD 27.500").
 *
 * @param locale - The language shown.
 * @param min - The lowest price, in minor units.
 * @param max - The highest price, in minor units.
 * @param currency - The currency.
 * @returns The price or range.
 */
export function formatMinorRange(
  locale: SupportedLocale,
  min: number,
  max: number,
  currency: StoreCurrency,
): string {
  const low = formatMinorAmount(locale, min, currency);
  return min === max ? low : `${low} – ${formatMinorAmount(locale, max, currency)}`;
}
