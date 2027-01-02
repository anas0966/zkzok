/**
 * The words and amounts the orders' screens share (P6-04).
 * @module mobile
 */
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import type { SupportedLocale } from '@zkzok/i18n/locales';

/**
 * Formats an order's amount in minor units, in the screen's language.
 *
 * @param locale - The language.
 * @param minor - The amount.
 * @param currency - The order's currency.
 * @returns E.g. "JOD 34.750".
 * @see formatMinorAmount - the shared formatter.
 */
export function formatOrderAmount(
  locale: SupportedLocale,
  minor: number,
  currency: string,
): string {
  return formatMinorAmount(locale, minor, currency as StoreCurrency);
}
