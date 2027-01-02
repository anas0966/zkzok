/**
 * The platform site's pages and their addresses (P5-13, ADR-0036): Arabic at the root and
 * English under `/en/`, every page in both. The header, the footer and the language switch
 * are built from this list, so a link never points at a page that is not built.
 * @module site
 */
import type { SupportedLocale } from '@zkzok/i18n';

/** Every page the design has in scope (P5-13), built or still to come. */
export type SitePageKey =
  | 'home'
  | 'pricing'
  | 'features'
  | 'multiStore'
  | 'payments'
  | 'shipping'
  | 'ai'
  | 'pos'
  | 'analytics'
  | 'fashion'
  | 'saudi'
  | 'enterprise'
  | 'security'
  | 'contact'
  | 'contactThanks'
  | 'terms';

/** The built pages' paths without the language prefix; the home page's is empty. */
export const SITE_PAGES: Readonly<Partial<Record<SitePageKey, string>>> = {
  home: '',
  pricing: 'pricing',
  features: 'features',
  multiStore: 'features/multi-store',
  payments: 'features/payments',
  shipping: 'features/shipping',
  ai: 'features/ai-assistant',
  pos: 'features/point-of-sale',
  analytics: 'features/analytics',
  fashion: 'solutions/fashion',
  saudi: 'solutions/saudi-arabia',
  security: 'security',
  terms: 'terms',
  enterprise: 'enterprise',
  contact: 'contact',
  contactThanks: 'contact/thanks',
};

/** The pages built from the feature template (188–193), in the design's order. */
export const FEATURE_PAGES = [
  'multiStore',
  'payments',
  'shipping',
  'ai',
  'pos',
  'analytics',
] as const;

/** The pages built from the topic template (194, 195, 202, 196): hero, cards, grid, extras. */
export const TOPIC_PAGES = ['fashion', 'saudi', 'security', 'enterprise'] as const;

/** A page built from the topic template. */
export type TopicPageKey = (typeof TOPIC_PAGES)[number];

/**
 * Tells whether a page is built from the topic template.
 *
 * @param page - A page.
 * @returns True for 194, 195, 202 and 196.
 */
export function isTopicPage(page: SiteRoutePage): page is TopicPageKey {
  return (TOPIC_PAGES as readonly string[]).includes(page);
}

/** A page built from the feature template. */
export type FeaturePageKey = (typeof FEATURE_PAGES)[number];

/**
 * Tells whether a page is built from the feature template.
 *
 * @param page - A page.
 * @returns True for 188–193.
 */
export function isFeaturePage(page: SiteRoutePage): page is FeaturePageKey {
  return (FEATURE_PAGES as readonly string[]).includes(page);
}

/** A page the visitor may land on: a site page, or the 404 page. */
export type SiteRoutePage = SitePageKey | 'notFound';

/** The site's languages, Arabic first (it is at the root). */
export const SITE_LOCALES = ['ar', 'en'] as const satisfies readonly SupportedLocale[];

/** A language of the site. */
export type SiteLocale = (typeof SITE_LOCALES)[number];

/** A page in a language. */
export interface SiteRoute {
  readonly page: SiteRoutePage;
  readonly locale: SiteLocale;
}

/**
 * Builds a page's address in a language, with a trailing slash (each page is a folder).
 *
 * @param locale - The language.
 * @param page - The page.
 * @returns The path, e.g. `/` or `/en/pricing/`.
 * @throws Error for a page that is not built (links are drawn only after `isSitePage`).
 */
export function buildSitePath(locale: SiteLocale, page: SitePageKey): string {
  const prefix = locale === 'ar' ? '/' : '/en/';
  const path = SITE_PAGES[page];
  if (path === undefined) throw new Error(`The page "${page}" is not built.`);
  return path === '' ? prefix : `${prefix}${path}/`;
}

/**
 * Lists every page in every language, as Astro's `getStaticPaths` wants them: the rest
 * parameter is the path after the domain, `undefined` for the Arabic home page.
 *
 * @returns The pages to build.
 * @see buildSitePath - the same addresses.
 */
export function listSiteRoutes(): {
  readonly slug: string | undefined;
  readonly route: SiteRoute;
}[] {
  return SITE_LOCALES.flatMap((locale) =>
    (Object.keys(SITE_PAGES) as SitePageKey[]).map((page) => {
      const slug = buildSitePath(locale, page).replace(/^\/|\/$/gu, '');
      return { slug: slug === '' ? undefined : slug, route: { page, locale } };
    }),
  );
}

/**
 * Tells whether a page is built, so links are drawn only to pages that exist.
 *
 * @param page - A page.
 * @returns True when the site has it.
 */
export function isSitePage(page: SitePageKey): boolean {
  return Object.hasOwn(SITE_PAGES, page);
}
