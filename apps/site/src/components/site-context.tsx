/**
 * What every part of a site page reads (P5-13): the page and its language, the merchant
 * admin's address, the published plans, and the page's messages.
 * @module site
 */
import { I18nProvider, useI18n, type I18nValue } from '@zkzok/i18n/react';
import { createContext, use, type ReactNode } from 'react';
import { SITE_CATALOGS, type SiteCatalog } from '../lib/site-messages.ts';
import type { SitePlan } from '../lib/site-plans.ts';
import type { SiteRoute } from '../lib/site-routes.ts';

/** The page being built. */
export interface SiteContextValue {
  readonly route: SiteRoute;
  /** The merchant admin, for sign-up and sign-in. */
  readonly appUrl: string;
  /** The API, where the sales forms post (P5-13, 206 and 196). */
  readonly apiUrl: string;
  /** The published plans, cheapest first. */
  readonly plans: readonly SitePlan[];
}

/** The page being built; null outside a page. */
const SiteContext = createContext<SiteContextValue | null>(null);

/**
 * Gives a page its route, links, plans and messages (no document changes: it is built once).
 *
 * @param props - The page's value and its content.
 * @param props.value - The route, the admin's address and the plans.
 * @param props.children - The page.
 * @returns The provider.
 * @see useSite - reads it.
 */
export function SiteProvider({
  value,
  children,
}: {
  readonly value: SiteContextValue;
  readonly children: ReactNode;
}): React.JSX.Element {
  const { locale } = value.route;
  return (
    <SiteContext value={value}>
      <I18nProvider
        initialLocale={locale}
        catalogs={{ [locale]: SITE_CATALOGS[locale] }}
        applyToDocument={false}
      >
        {children}
      </I18nProvider>
    </SiteContext>
  );
}

/**
 * Reads the page being built.
 *
 * @returns The route, the admin's address and the plans.
 * @throws Error outside `SiteProvider`.
 */
export function useSite(): SiteContextValue {
  const value = use(SiteContext);
  if (!value) throw new Error('useSite must be used inside SiteProvider.');
  return value;
}

/**
 * Reads the page's messages and formatters.
 *
 * @returns The translator for the page's language.
 */
export function useSiteText(): I18nValue<SiteCatalog> {
  return useI18n<SiteCatalog>();
}
