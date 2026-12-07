/**
 * Number, currency, date and list formatting with Western digits and the Gregorian calendar.
 * @module i18n
 */
import { toIntlLocale, type SupportedLocale } from './locales.ts';

/**
 * Formats a number in the language's conventions, with Western digits.
 *
 * @param locale - The language.
 * @param value - The number.
 * @param options - `Intl.NumberFormat` options (percent, compact…).
 * @param region - Optional country, e.g. `SA`.
 * @returns The formatted number, e.g. `1,234.5`.
 * @see toIntlLocale - digits and calendar.
 */
export function formatNumber(
  locale: SupportedLocale,
  value: number,
  options?: Intl.NumberFormatOptions,
  region?: string,
): string {
  return new Intl.NumberFormat(toIntlLocale(locale, region), options).format(value);
}

/**
 * Formats an amount of money with the currency's own number of decimals (from CLDR):
 * none for SYP and IQD, two for SAR, three for JOD and KWD.
 *
 * @param locale - The language.
 * @param amount - The amount in major units (e.g. 49.5 riyals).
 * @param currency - ISO 4217 code, e.g. `SAR`.
 * @param region - Optional country, e.g. `SA`.
 * @returns The formatted amount, e.g. `SAR 49.00`.
 * @see formatNumber - the general number formatter.
 */
export function formatCurrency(
  locale: SupportedLocale,
  amount: number,
  currency: string,
  region?: string,
): string {
  return formatNumber(locale, amount, { style: 'currency', currency }, region);
}

/**
 * Formats a date (and optionally time) in the Gregorian calendar with Western digits.
 *
 * @param locale - The language.
 * @param date - The date.
 * @param options - `Intl.DateTimeFormat` options; pass `timeZone` for the store's zone.
 * @param region - Optional country, e.g. `SA`.
 * @returns The formatted date, e.g. `7 ديسمبر 2026`.
 * @see toIntlLocale - digits and calendar.
 */
export function formatDate(
  locale: SupportedLocale,
  date: Date,
  options?: Intl.DateTimeFormatOptions,
  region?: string,
): string {
  return new Intl.DateTimeFormat(toIntlLocale(locale, region), options).format(date);
}

/**
 * Joins items into a sentence-style list: "a, b, and c" or "أ وب".
 *
 * @param locale - The language.
 * @param items - The items.
 * @param options - `Intl.ListFormat` options (conjunction or disjunction).
 * @returns The joined list.
 */
export function formatList(
  locale: SupportedLocale,
  items: readonly string[],
  options?: Intl.ListFormatOptions,
): string {
  return new Intl.ListFormat(toIntlLocale(locale), options).format(items);
}
