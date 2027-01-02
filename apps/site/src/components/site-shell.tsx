/**
 * The frame of every site page (P5-13, screens 185–212): the announcement bar, the header
 * with its menus, the language switch and the sign-up button, and the footer.
 * Menus use `<details>`, so they open without JavaScript.
 * @module site
 */
import { Button, Icon } from '@zkzok/ui';
import type { ReactNode } from 'react';
import type { SiteMessageKey } from '../lib/site-messages.ts';
import { FOOTER_MENUS, HEADER_MENUS, LEGAL_MENU, listBuiltPages } from '../lib/site-menus.ts';
import { buildSitePath, type SiteLocale, type SitePageKey } from '../lib/site-routes.ts';
import { useSite, useSiteText } from './site-context.tsx';

/** The classes of a page-wide row: the design's 1280px column with side margins. */
export const SITE_COLUMN = 'mx-auto w-full max-w-7xl px-5 md:px-8';

/**
 * The platform's mark and name.
 *
 * @returns The logo.
 */
export function SiteLogo(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <span className="inline-flex items-center gap-2 text-heading-h5">
      <span className="grid size-7 place-items-center rounded-md bg-foreground text-background">
        <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 fill-current">
          <path d="M8 1 15 8 8 15 1 8Z" />
        </svg>
      </span>
      {t('site.brand')}
    </span>
  );
}

/**
 * Builds the address of the same page in the other language, for the language switch.
 *
 * @param locale - The page's language.
 * @param page - The page; the 404 page switches to the other home page.
 * @returns The other language's address.
 */
export function buildOtherLanguagePath(locale: SiteLocale, page: SitePageKey | 'notFound'): string {
  return buildSitePath(locale === 'ar' ? 'en' : 'ar', page === 'notFound' ? 'home' : page);
}

/**
 * A link to a site page in the page's language, labelled with the page's name.
 *
 * @param props - The page and the link's classes.
 * @param props.page - The page.
 * @param props.className - Its classes.
 * @returns The link.
 */
export function SitePageLink({
  page,
  className,
}: {
  readonly page: SitePageKey;
  readonly className?: string;
}): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  return (
    <a href={buildSitePath(route.locale, page)} className={className}>
      {t(`site.link.${page}` as SiteMessageKey)}
    </a>
  );
}

/**
 * The announcement bar.
 *
 * @returns The bar.
 */
function SiteAnnouncement(): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <div className="bg-foreground px-5 py-2 text-center text-body-small text-background">
      <span className="me-2 rounded-sm bg-background px-1.5 py-0.5 text-label-small text-foreground">
        {t('site.announcement.badge')}
      </span>
      {t('site.announcement.text')}
    </div>
  );
}

/**
 * The header: logo, menus, language switch, sign-in and sign-up. On a phone the menus fold
 * into one "Menu" panel.
 *
 * @returns The header.
 */
function SiteHeader(): React.JSX.Element {
  const { route, appUrl } = useSite();
  const { t } = useSiteText();
  const menus = HEADER_MENUS.map((menu) => ({ ...menu, built: listBuiltPages(menu) })).filter(
    (menu) => menu.built.length > 0,
  );
  const menuItems = menus.map((menu) =>
    menu.built.length === 1 && menu.built[0] ? (
      <li key={menu.label}>
        <SitePageLink page={menu.built[0]} className="text-label-default hover:text-brand" />
      </li>
    ) : (
      <li key={menu.label}>
        <details className="group relative">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-label-default hover:text-brand">
            {t(menu.label)}
            <Icon name="chev" size={14} />
          </summary>
          <ul className="z-10 mt-2 flex min-w-52 flex-col gap-1 rounded-lg border border-border bg-popover p-2 shadow-md lg:absolute lg:start-0">
            {menu.built.map((page) => (
              <li key={page}>
                <SitePageLink
                  page={page}
                  className="block rounded-md px-3 py-2 text-body-default hover:bg-muted"
                />
              </li>
            ))}
          </ul>
        </details>
      </li>
    ),
  );
  return (
    <header className="relative border-b border-border bg-background">
      <div className={`${SITE_COLUMN} flex items-center gap-7 py-4`}>
        <a href={buildSitePath(route.locale, 'home')} aria-label={t('site.home.label')}>
          <SiteLogo />
        </a>
        {menuItems.length > 0 && (
          <nav aria-label={t('site.nav.label')} className="hidden lg:block">
            <ul className="flex items-center gap-7">{menuItems}</ul>
          </nav>
        )}
        <div className="ms-auto flex items-center gap-2 md:gap-5">
          <a
            href={buildOtherLanguagePath(route.locale, route.page)}
            hrefLang={route.locale === 'ar' ? 'en' : 'ar'}
            className="hidden items-center gap-1.5 text-label-default sm:flex"
          >
            <Icon name="globe" size={16} />
            {t('site.nav.languageCode')}
            <span className="sr-only">{t('site.nav.switchLanguage')}</span>
          </a>
          <Button asChild variant="ghost" className="hidden sm:inline-flex">
            <a href={`${appUrl}/sign-in`}>{t('site.nav.signIn')}</a>
          </Button>
          <Button asChild variant="brand">
            <a href={`${appUrl}/sign-up`}>{t('site.nav.startTrial')}</a>
          </Button>
          {/* The panel is laid out only while open (P5-16): closed, its menus widened the page. */}
          <details className="group/menu lg:hidden">
            <summary
              className="grid size-9 cursor-pointer list-none place-items-center rounded-md hover:bg-muted"
              aria-label={t('site.nav.menu')}
            >
              <Icon name="more" size={20} />
            </summary>
            <nav
              aria-label={t('site.nav.menu')}
              className="absolute inset-x-0 z-20 mt-4 hidden border-b border-border bg-background p-5 shadow-md group-open/menu:block"
            >
              <ul className="flex flex-col gap-4">
                {menuItems}
                <li>
                  <a
                    href={buildOtherLanguagePath(route.locale, route.page)}
                    hrefLang={route.locale === 'ar' ? 'en' : 'ar'}
                    className="text-label-default"
                  >
                    {t('site.nav.switchLanguage')}
                  </a>
                </li>
                <li>
                  <a href={`${appUrl}/sign-in`} className="text-label-default">
                    {t('site.nav.signIn')}
                  </a>
                </li>
              </ul>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

/**
 * The footer: the brand and language switch, the menus' columns, and the legal links.
 *
 * @returns The footer.
 */
function SiteFooter(): React.JSX.Element {
  const { route } = useSite();
  const { t } = useSiteText();
  const columns = FOOTER_MENUS.map((menu) => ({ ...menu, built: listBuiltPages(menu) })).filter(
    (menu) => menu.built.length > 0,
  );
  const legal = listBuiltPages(LEGAL_MENU);
  return (
    <footer className="border-t border-border">
      <div className={`${SITE_COLUMN} grid gap-10 py-16 md:grid-cols-[2fr_repeat(4,1fr)]`}>
        <div className="flex flex-col items-start gap-4">
          <SiteLogo />
          <p className="max-w-80 text-body-default text-muted-foreground">
            {t('site.footer.tagline')}
          </p>
          <a
            href={buildOtherLanguagePath(route.locale, route.page)}
            hrefLang={route.locale === 'ar' ? 'en' : 'ar'}
            className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-body-small"
          >
            <Icon name="globe" size={14} />
            {t('site.footer.languages')}
            <span className="sr-only">{t('site.nav.switchLanguage')}</span>
          </a>
        </div>
        {columns.map((column) => (
          <nav key={column.label} aria-label={t(column.label)}>
            <h2 className="text-label-default">{t(column.label)}</h2>
            <ul className="mt-3 flex flex-col gap-2.5">
              {column.built.map((page) => (
                <li key={page}>
                  <SitePageLink
                    page={page}
                    className="text-body-default text-muted-foreground hover:text-foreground"
                  />
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div
        className={`${SITE_COLUMN} flex flex-wrap items-center gap-4 border-t border-border py-8 text-body-small text-muted-foreground`}
      >
        <p>{t('site.footer.copyright', { year: new Date().getFullYear() })}</p>
        {legal.length > 0 && (
          <nav aria-label={t('site.footer.legal')} className="ms-auto">
            <ul className="flex gap-4">
              {legal.map((page) => (
                <li key={page}>
                  <SitePageLink page={page} className="hover:text-foreground" />
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
    </footer>
  );
}

/**
 * The frame of a site page around its content.
 *
 * @param props - The page's content.
 * @param props.children - The content.
 * @returns The page.
 */
export function SiteShell({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const { t } = useSiteText();
  return (
    <>
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:p-2"
      >
        {t('site.skip')}
      </a>
      <SiteAnnouncement />
      <SiteHeader />
      <main id="content">{children}</main>
      <SiteFooter />
    </>
  );
}
