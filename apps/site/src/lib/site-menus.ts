/**
 * The site's menus (P5-13): the header's groups and the footer's columns, as the design has
 * them. Only pages the site builds are drawn (`isSitePage`), so each menu grows as pages land.
 * @module site
 */
import type { SiteMessageKey } from './site-messages.ts';
import { isSitePage, type SitePageKey } from './site-routes.ts';

/** A menu: its heading and its pages, in order. */
export interface SiteMenu {
  readonly label: SiteMessageKey;
  readonly pages: readonly SitePageKey[];
}

/** The header's menus; a menu of one page is a plain link. */
export const HEADER_MENUS: readonly SiteMenu[] = [
  {
    label: 'site.nav.product',
    pages: ['features', 'multiStore', 'payments', 'shipping', 'ai', 'pos', 'analytics'],
  },
  { label: 'site.nav.solutions', pages: ['fashion', 'saudi', 'enterprise'] },
  { label: 'site.nav.pricing', pages: ['pricing'] },
  { label: 'site.nav.resources', pages: ['security', 'contact'] },
];

/** The footer's columns. */
export const FOOTER_MENUS: readonly SiteMenu[] = [
  {
    label: 'site.footer.product',
    pages: ['features', 'multiStore', 'pos', 'payments', 'shipping', 'ai'],
  },
  { label: 'site.footer.solutions', pages: ['fashion', 'saudi', 'enterprise'] },
  { label: 'site.footer.resources', pages: ['pricing', 'security'] },
  { label: 'site.footer.company', pages: ['contact'] },
];

/** The footer's legal links. */
export const LEGAL_MENU: SiteMenu = { label: 'site.footer.legal', pages: ['terms', 'security'] };

/**
 * Keeps a menu's built pages, dropping the ones still to come.
 *
 * @param menu - The menu.
 * @returns Its pages that exist; empty when none does.
 * @see isSitePage - what "built" means.
 */
export function listBuiltPages(menu: SiteMenu): SitePageKey[] {
  return menu.pages.filter(isSitePage);
}
