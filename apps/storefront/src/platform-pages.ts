/**
 * Renders the platform's own pages in a language (P3-02).
 * @module storefront
 */
import { createTranslator } from '@zkzok/i18n';
import { getTextDirection, type SupportedLocale } from '@zkzok/i18n/locales';
import type { Liquid } from 'liquidjs';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { PLATFORM_TEMPLATES } from './platform-templates.ts';
import { createThemeEngine } from './theme-engine.ts';

/** The storefront's messages; English is the reference for the keys. */
export type StorefrontCatalog = typeof en;

/** The platform pages. */
export type PlatformPage = 'not-found' | 'unavailable';

/** Each page's title message. */
const PAGE_TITLES = {
  'not-found': 'storefront.notFound.title',
  unavailable: 'storefront.unavailable.title',
} as const satisfies Record<PlatformPage, keyof StorefrontCatalog>;

/**
 * Reads the storefront's messages in a language.
 *
 * @param locale - The language.
 * @returns Its catalog.
 */
export function readStorefrontCatalog(locale: SupportedLocale): StorefrontCatalog {
  return locale === 'ar' ? ar : en;
}

/** One engine per language, built on first use and kept for the Worker's life. */
const ENGINES = new Map<SupportedLocale, { engine: Liquid; translate: (key: string) => string }>();

/**
 * Returns the language's engine and translator, building them the first time.
 *
 * @param locale - The language.
 * @returns The engine and its translator.
 */
function readPlatformEngine(locale: SupportedLocale) {
  let entry = ENGINES.get(locale);
  if (!entry) {
    const t = createTranslator(locale, readStorefrontCatalog(locale));
    const translate = (key: string) => t(key as keyof StorefrontCatalog);
    entry = {
      engine: createThemeEngine({
        templates: PLATFORM_TEMPLATES,
        translate: (key) => translate(key),
      }),
      translate,
    };
    ENGINES.set(locale, entry);
  }
  return entry;
}

/**
 * Renders a platform page.
 *
 * @param page - Which page.
 * @param locale - Its language; sets `lang` and `dir`.
 * @returns The HTML document.
 * @see createThemeEngine - the engine.
 */
export async function renderPlatformPage(
  page: PlatformPage,
  locale: SupportedLocale,
): Promise<string> {
  const { engine, translate } = readPlatformEngine(locale);
  return String(
    await engine.renderFile(`pages/${page}`, {
      locale,
      dir: getTextDirection(locale),
      page_title: translate(PAGE_TITLES[page]),
    }),
  );
}
