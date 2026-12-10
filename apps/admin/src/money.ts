/**
 * Showing amounts the API sends in minor units (ADR-0016), with the currency's own digits
 * (ISO 4217): 1.005 JOD, 49.00 USD. Shared by every screen that shows prices.
 * @module admin
 */
import { CURRENCY_MINOR_DIGITS, formatMinorUnits } from '@zkzok/core/stores/money';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatNumber, type SupportedLocale } from '@zkzok/i18n';

/**
 * Formats an amount in minor units for display, in the admin's language.
 *
 * @param locale - The admin's language.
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
 * @param locale - The admin's language.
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
