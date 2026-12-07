/**
 * Supported languages, their direction, and how a request's language is chosen.
 * See docs/decisions/0005-i18n-icu-formatjs.md.
 * @module i18n
 */

/** Interface languages; the first is the default. Adding one also needs its messages file. */
export const SUPPORTED_LOCALES = ['ar', 'en'] as const;

/** One interface language. */
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

/** Language used when nothing else matches: Arabic, the main market. */
export const DEFAULT_LOCALE: SupportedLocale = 'ar';

/** Languages written right to left. */
const RTL_LOCALES: ReadonlySet<SupportedLocale> = new Set(['ar']);

/**
 * Tells whether a value is one of the supported languages.
 *
 * @param value - A language code such as `ar`.
 * @returns True for a supported language.
 */
export function isSupportedLocale(value: string): value is SupportedLocale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Returns the text direction of a language.
 *
 * @param locale - The language.
 * @returns `rtl` for Arabic, `ltr` otherwise.
 */
export function getTextDirection(locale: SupportedLocale): 'rtl' | 'ltr' {
  return RTL_LOCALES.has(locale) ? 'rtl' : 'ltr';
}

/**
 * Builds the `Intl` locale tag every formatter uses: Western digits (`nu-latn`) and the
 * Gregorian calendar (`ca-gregory`) in all languages, since some Arabic regions default to
 * Arabic-Indic digits or the Hijri calendar.
 *
 * @param locale - The language.
 * @param region - Optional ISO 3166 country of the store or customer, e.g. `SA`.
 * @returns The tag, e.g. `ar-SA-u-ca-gregory-nu-latn`.
 */
export function toIntlLocale(locale: SupportedLocale, region?: string): string {
  return `${locale}${region ? `-${region.toUpperCase()}` : ''}-u-ca-gregory-nu-latn`;
}

/**
 * Reads the language tags of an `Accept-Language` header, highest weight first.
 *
 * @param header - The header value, e.g. `en-US, ar;q=0.9`.
 * @returns The tags in preference order; tags with weight 0 are dropped.
 */
export function parseAcceptLanguage(header: string): string[] {
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const weight = params.find((p) => p.trim().startsWith('q='));
      return { tag: tag.trim(), q: weight ? Number(weight.trim().slice(2)) : 1, index };
    })
    .filter(({ tag, q }) => tag !== '' && tag !== '*' && q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index)
    .map(({ tag }) => tag);
}

/**
 * Picks the first supported language from preferences, matching on the base language
 * (`ar-SY` → `ar`), and falls back to Arabic.
 *
 * @param preferences - Tags in preference order (user setting, store default, header…).
 * @returns The language to use.
 * @see parseAcceptLanguage - turns a header into preferences.
 */
export function resolveLocale(preferences: readonly string[]): SupportedLocale {
  for (const tag of preferences) {
    const base = tag.toLowerCase().split('-')[0] ?? '';
    if (isSupportedLocale(base)) return base;
  }
  return DEFAULT_LOCALE;
}
