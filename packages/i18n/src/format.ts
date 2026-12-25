/**
 * Number, currency, date and list formatting with Western digits and the Gregorian calendar.
 * @module i18n
 */
import { toIntlLocale, type SupportedLocale } from './locales.ts';

/**
 * Built Intl formatters, keyed by kind, locale and options. Building one is costly (it loads
 * CLDR data), and a list of 40 prices would otherwise build 40; with the cache it builds one.
 */
const FORMATTER_CACHE = new Map<string, unknown>();

/**
 * Returns the formatter built for this kind, locale and options, building it the first time.
 *
 * @param kind - What it formats, part of the key (`number`, `date`…).
 * @param locales - The Intl locale(s).
 * @param options - Its options; equal options (same keys in the same order) share a formatter.
 * @param build - Builds the formatter when none is cached.
 * @returns The cached formatter.
 */
function readCachedFormatter<F>(
  kind: string,
  locales: string | readonly string[] | undefined,
  options: object | undefined,
  build: () => F,
): F {
  const key = `${kind}|${String(locales)}|${options ? JSON.stringify(options) : ''}`;
  let formatter = FORMATTER_CACHE.get(key) as F | undefined;
  if (formatter === undefined) {
    formatter = build();
    FORMATTER_CACHE.set(key, formatter);
  }
  return formatter;
}

/**
 * Returns a shared `Intl.NumberFormat`, built once per locale and options.
 *
 * @param locales - The Intl locale(s), e.g. `ar-u-nu-latn`.
 * @param options - `Intl.NumberFormat` options.
 * @returns The formatter.
 * @see formatNumber - formats with it.
 * @see createTranslator - messages share these formatters.
 */
export function readNumberFormat(
  locales?: string | string[],
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  return readCachedFormatter(
    'number',
    locales,
    options,
    () => new Intl.NumberFormat(locales, options),
  );
}

/**
 * Returns a shared `Intl.DateTimeFormat`, built once per locale and options.
 *
 * @param locales - The Intl locale(s).
 * @param options - `Intl.DateTimeFormat` options.
 * @returns The formatter.
 * @see formatDate - formats with it.
 */
export function readDateTimeFormat(
  locales?: string | string[],
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  return readCachedFormatter(
    'date',
    locales,
    options,
    () => new Intl.DateTimeFormat(locales, options),
  );
}

/**
 * Returns shared `Intl.PluralRules`, built once per locale and options.
 *
 * @param locales - The Intl locale(s).
 * @param options - `Intl.PluralRules` options.
 * @returns The plural rules.
 * @see createTranslator - plural messages use them.
 */
export function readPluralRules(
  locales?: string | string[],
  options?: Intl.PluralRulesOptions,
): Intl.PluralRules {
  return readCachedFormatter(
    'plural',
    locales,
    options,
    () => new Intl.PluralRules(locales, options),
  );
}

/**
 * Formats a number in the language's conventions, with Western digits.
 *
 * @param locale - The language.
 * @param value - The number.
 * @param options - `Intl.NumberFormat` options (percent, compact…).
 * @param region - Optional country, e.g. `SA`.
 * @returns The formatted number, e.g. `1,234.5`.
 * @see toIntlLocale - digits and calendar.
 * @see readNumberFormat - the shared formatter it uses.
 */
export function formatNumber(
  locale: SupportedLocale,
  value: number,
  options?: Intl.NumberFormatOptions,
  region?: string,
): string {
  return readNumberFormat(toIntlLocale(locale, region), options).format(value);
}

/**
 * Formats a byte count for a file ("1.2 MB", "380 KB"): megabytes to one decimal from a
 * million bytes, else whole kilobytes (at least 1).
 *
 * @param locale - The language.
 * @param bytes - The size.
 * @returns The size with its unit.
 * @see formatNumber - the number.
 */
export function formatFileSize(locale: SupportedLocale, bytes: number): string {
  return bytes >= 1_000_000
    ? `${formatNumber(locale, Math.round(bytes / 100_000) / 10)} MB`
    : `${formatNumber(locale, Math.max(1, Math.round(bytes / 1_000)))} KB`;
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
 * @see readDateTimeFormat - the shared formatter it uses.
 */
export function formatDate(
  locale: SupportedLocale,
  date: Date,
  options?: Intl.DateTimeFormatOptions,
  region?: string,
): string {
  return readDateTimeFormat(toIntlLocale(locale, region), options).format(date);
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
  const locales = toIntlLocale(locale);
  return readCachedFormatter(
    'list',
    locales,
    options,
    () => new Intl.ListFormat(locales, options),
  ).format(items);
}

/**
 * Names a country or region in the language (Intl, so there is no list to translate).
 *
 * @param locale - The language.
 * @param code - ISO 3166 code, e.g. `SA`.
 * @returns Its name ("Saudi Arabia", "السعودية"), or the code when Intl has none.
 */
export function formatRegionName(locale: SupportedLocale, code: string): string {
  return new Intl.DisplayNames([toIntlLocale(locale)], { type: 'region' }).of(code) ?? code;
}

/**
 * Names a language in the language shown (Intl).
 *
 * @param locale - The language shown.
 * @param code - The language named, e.g. `ar`.
 * @returns Its name ("Arabic", "العربية"), or the code when Intl has none.
 * @see formatRegionName - the same for countries.
 */
export function formatLanguageName(locale: SupportedLocale, code: string): string {
  return new Intl.DisplayNames([toIntlLocale(locale)], { type: 'language' }).of(code) ?? code;
}
