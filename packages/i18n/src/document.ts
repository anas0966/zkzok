/**
 * Applies the language to the page.
 * @module i18n
 */
import { getTextDirection, type SupportedLocale } from './locales.ts';

/**
 * Sets `lang` and `dir` on the root element, so CSS logical properties, the `rtl:` variant
 * and screen readers follow the language.
 *
 * @param locale - The language.
 * @param root - The element to update; defaults to `<html>`.
 * @returns The direction that was applied.
 * @see getTextDirection - the direction of each language.
 */
export function applyDocumentLocale(
  locale: SupportedLocale,
  root: HTMLElement = document.documentElement,
): 'rtl' | 'ltr' {
  const dir = getTextDirection(locale);
  root.lang = locale;
  root.dir = dir;
  return dir;
}
