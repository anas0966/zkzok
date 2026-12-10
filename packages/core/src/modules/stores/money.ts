/**
 * Money as integers in a currency's minor unit (ADR-0016): the digits of each store currency
 * (ISO 4217), and exact conversion between decimal text and minor units, with no floating
 * point. Pure and dependency-free, so the admin parses prices exactly as the server does.
 * @module stores
 */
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
} as const satisfies Record<StoreCurrency, 0 | 2 | 3>;

/** The largest amount accepted anywhere, in minor units (far inside a safe integer). */
export const MAX_MINOR_AMOUNT = 1_000_000_000_000;

/** Arabic-Indic (U+0660…) and Extended Arabic-Indic (U+06F0…) digits, as typed on Arabic keyboards. */
const EASTERN_DIGITS = /[٠-٩۰-۹]/gu;

/**
 * Reads a typed amount ("12.5", "١٢٫٥") as an integer in the currency's minor unit. Only
 * plain decimals are accepted: no sign, grouping, exponent, or more digits than the
 * currency has (refused, never rounded).
 *
 * @param text - The amount as typed.
 * @param currency - Its currency.
 * @returns The amount in minor units, or `null` when not a valid amount.
 * @see formatMinorUnits - the way back.
 */
export function parseMinorUnits(text: string, currency: StoreCurrency): number | null {
  const digits = CURRENCY_MINOR_DIGITS[currency];
  const normalized = text
    .trim()
    .replace(EASTERN_DIGITS, (digit) => String((digit.codePointAt(0) ?? 0) & 0xf))
    .replace('٫', '.');
  const match = /^(?<whole>\d*)(?:\.(?<fraction>\d+))?$/u.exec(normalized);
  const whole = match?.groups?.['whole'] ?? '';
  const fraction = match?.groups?.['fraction'] ?? '';
  if (!match || (whole === '' && fraction === '') || fraction.length > digits) return null;
  if (whole.length > 15) return null;
  const amount = Number(whole || '0') * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  return amount <= MAX_MINOR_AMOUNT ? amount : null;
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
  const digits: number = CURRENCY_MINOR_DIGITS[currency];
  const text = String(Math.trunc(minor)).padStart(digits + 1, '0');
  return digits === 0 ? text : `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
