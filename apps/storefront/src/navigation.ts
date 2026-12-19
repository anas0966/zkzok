/**
 * The theme's navigation (P3-06c): the header's links and the footer's columns from the
 * store's menus, with the store's own paths in the page's language; without menus, its
 * visible collections, as before menus existed.
 * @module storefront
 */
import type { StorefrontMenu, StorefrontMenuItem } from '@zkzok/core/online-store';
import type { PlatformStore } from './platform-api.ts';

/** A link as the theme draws it. */
interface NavigationLink {
  readonly title: string;
  readonly url: string;
  /** Whether it leaves the store (drawn with `rel="noopener"`). */
  readonly external: boolean;
  readonly children: readonly NavigationLink[];
}

/** A footer column. */
interface NavigationColumn {
  readonly title: string;
  readonly links: readonly NavigationLink[];
}

/** The header's links and the footer's columns. */
export interface Navigation {
  readonly navLinks: readonly NavigationLink[];
  readonly footerColumns: readonly NavigationColumn[];
}

/** How many collections stand in for a missing menu. */
const FALLBACK_LINKS = 6;

/**
 * Turns a menu's item into a link of the page: the store's own paths take the page's
 * language prefix (the home page is the prefix itself).
 *
 * @param item - The item.
 * @param prefix - The page's language prefix (`''` or `/en`).
 * @returns The link.
 */
function convertMenuItem(item: StorefrontMenuItem, prefix: string): NavigationLink {
  const url = item.localized
    ? item.url === '/'
      ? prefix || '/'
      : `${prefix}${item.url}`
    : item.url;
  return {
    title: item.title,
    url,
    external: item.external,
    children: item.children.map((child) => convertMenuItem(child, prefix)),
  };
}

/**
 * Builds the page's navigation from the store's menus.
 *
 * @param store - The store, with its menus.
 * @param prefix - The page's language prefix (`''` or `/en`).
 * @param collections - The visible collections with their addresses, for a missing menu.
 * @param shopTitle - The fallback footer column's heading ("Shop").
 * @returns The header's links and the footer's columns.
 */
export function buildNavigation(
  store: Pick<PlatformStore, 'menus'>,
  prefix: string,
  collections: readonly { readonly title: string; readonly url: string }[],
  shopTitle: string,
): Navigation {
  const fallback = collections.slice(0, FALLBACK_LINKS).map((collection) => ({
    title: collection.title,
    url: collection.url,
    external: false,
    children: [],
  }));
  const convertMenu = (menu: StorefrontMenu) =>
    menu.items.map((item) => convertMenuItem(item, prefix));
  return {
    navLinks: store.menus.header ? convertMenu(store.menus.header) : fallback,
    footerColumns:
      store.menus.footer.length > 0
        ? store.menus.footer.map((menu) => ({ title: menu.title, links: convertMenu(menu) }))
        : [{ title: shopTitle, links: fallback }],
  };
}
