/**
 * Pure rules of navigation menus (P3-06c): limits, the input a save takes (items with links
 * by id, one level of children, safe custom links), checking titles against the store's
 * languages, the ids a menu links to, and the links a shopper follows.
 * @module online-store
 */
import { z } from 'zod';
import { parseServiceInput, ServiceError } from '../../errors.ts';
import {
  createLocalizedTexts,
  findTextLanguageProblem,
  type StoreLanguages,
} from './localized-texts.ts';
import type { LocalizedTexts } from './schema.ts';
import { chooseLocalizedText } from './theme-settings.ts';

/** Why a menu request was refused. */
export type MenuErrorCode = 'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'LIMIT_REACHED';

/** A refused menu request. */
export class MenuError extends ServiceError<MenuErrorCode> {}

/** How many menus a store may have, and how big one may be. */
export const MENU_LIMITS = {
  perStore: 20,
  /** Items in one menu, children included. */
  items: 50,
  /** Children of one item. */
  children: 20,
  titleLength: 80,
  urlLength: 2048,
  /** Menus shown as footer columns. */
  footerColumns: 3,
} as const;

/** Where a menu shows in the theme. */
export const MENU_PLACEMENTS = ['header', 'footer', 'none'] as const;

/** One placement. */
export type MenuPlacement = (typeof MENU_PLACEMENTS)[number];

/**
 * A link a merchant writes, in a menu or as a redirect's target: a web address (`https://…`,
 * `http://…`) or a path of the store (`/…`). Not `//…` nor `/\…`, which browsers read as
 * another host (P3-11), and nothing else (`javascript:`, `data:`…).
 */
export const LINK_TARGET = /^(?:https?:\/\/[^\s/\\][^\s]*|\/(?![/\\])[^\s]*)$/u;

/** Where an item goes: a page of the store by kind, an item of it by id, or an address. */
const MENU_LINK = z.discriminatedUnion('type', [
  z.strictObject({ type: z.enum(['home', 'search']) }),
  z.strictObject({ type: z.enum(['collection', 'product', 'page']), id: z.uuid() }),
  z.strictObject({
    type: z.literal('url'),
    url: z.string().trim().max(MENU_LIMITS.urlLength).regex(LINK_TARGET),
  }),
]);

/** A link as saved. */
export type MenuLink = z.output<typeof MENU_LINK>;

/** A child item: a title and a link, and no children of its own. */
const MENU_CHILD = z.strictObject({
  title: createLocalizedTexts(MENU_LIMITS.titleLength),
  link: MENU_LINK,
});

/** A top item, with its children. */
const MENU_ITEM = MENU_CHILD.extend({
  children: z.array(MENU_CHILD).max(MENU_LIMITS.children).default([]),
});

/** A menu's items as saved. */
export type MenuItem = z.output<typeof MENU_ITEM>;

/** What saving a menu takes. */
const MENU_INPUT = z.object({
  /** Its name by language; the footer shows it above its column. */
  title: createLocalizedTexts(MENU_LIMITS.titleLength),
  placement: z.enum(MENU_PLACEMENTS),
  items: z
    .array(MENU_ITEM)
    .refine(
      (items) =>
        items.reduce((total, item) => total + 1 + item.children.length, 0) <= MENU_LIMITS.items,
      'tooMany',
    ),
});

/** A menu as sent by the admin. */
export type MenuInput = z.input<typeof MENU_INPUT>;

/** A menu as checked. */
export type ParsedMenu = z.output<typeof MENU_INPUT>;

/**
 * Validates a menu's input, naming the first field at fault.
 *
 * @param input - The input.
 * @returns The checked input.
 * @throws MenuError `VALIDATION` naming the field (`items.2.link.url`).
 * @see checkMenuLanguages - its titles, once the store is known.
 */
export function parseMenuInput(input: MenuInput): ParsedMenu {
  return parseServiceInput(MENU_INPUT, input, (field) => new MenuError('VALIDATION', field));
}

/**
 * Lists a menu's items with where each sits, the children after their parent.
 *
 * @param items - The menu's items.
 * @returns Each item with its field path (`items.1`, `items.1.children.0`).
 */
function listMenuEntries(
  items: readonly MenuItem[],
): { readonly path: string; readonly title: LocalizedTexts; readonly link: MenuLink }[] {
  return items.flatMap((item, index) => [
    { path: `items.${String(index)}`, title: item.title, link: item.link },
    ...item.children.map((child, childIndex) => ({
      path: `items.${String(index)}.children.${String(childIndex)}`,
      title: child.title,
      link: child.link,
    })),
  ]);
}

/**
 * Checks a menu's titles against the store's languages: none in a language it does not
 * offer, and each in its own.
 *
 * @param menu - The checked input.
 * @param store - The store's languages.
 * @throws MenuError `VALIDATION` naming the title (`items.0.title.ar`).
 */
export function checkMenuLanguages(menu: ParsedMenu, store: StoreLanguages): void {
  const titles = [
    { path: 'title', texts: menu.title },
    ...listMenuEntries(menu.items).map((entry) => ({
      path: `${entry.path}.title`,
      texts: entry.title,
    })),
  ];
  for (const { path, texts } of titles) {
    const language = findTextLanguageProblem(texts, store, true);
    if (language !== null) throw new MenuError('VALIDATION', `${path}.${language}`);
  }
}

/** The items a menu links to by id, by kind, each with where the first link to it sits. */
export interface MenuTargetIds {
  readonly collection: ReadonlyMap<string, string>;
  readonly product: ReadonlyMap<string, string>;
  readonly page: ReadonlyMap<string, string>;
}

/**
 * Lists the collections, products and pages menus link to.
 *
 * @param menus - The menus' items.
 * @returns The ids by kind, with each one's first link's field path (`items.1.link.id`).
 */
export function listMenuTargetIds(menus: readonly (readonly MenuItem[])[]): MenuTargetIds {
  const ids = { collection: new Map<string, string>(), product: new Map(), page: new Map() };
  for (const items of menus) {
    for (const { path, link } of listMenuEntries(items)) {
      if (link.type === 'collection' || link.type === 'product' || link.type === 'page') {
        if (!ids[link.type].has(link.id)) ids[link.type].set(link.id, `${path}.link.id`);
      }
    }
  }
  return ids;
}

/** A menu link as a shopper follows it. */
export interface StorefrontMenuItem {
  readonly title: string;
  /** A path of the store (`/collections/linen`) or an address. */
  readonly url: string;
  /** Whether the path takes the shopper's language prefix (the store's own pages). */
  readonly localized: boolean;
  /** Whether it leaves the store. */
  readonly external: boolean;
  readonly children: readonly StorefrontMenuItem[];
}

/** A menu as the theme shows it. */
export interface StorefrontMenu {
  readonly title: string;
  readonly items: readonly StorefrontMenuItem[];
}

/** The addresses of the items links point at, by kind and id (what the shopper may see). */
export interface MenuTargetPaths {
  readonly collection: ReadonlyMap<string, string>;
  readonly product: ReadonlyMap<string, string>;
  readonly page: ReadonlyMap<string, string>;
}

/**
 * Builds a menu's links for a shopper: titles in their language (or the store's), and only
 * links they may follow; an item whose target is gone or hidden drops with its children.
 *
 * @param menu - The menu as saved.
 * @param menu.title - Its name by language.
 * @param menu.items - Its items.
 * @param paths - The handles the shopper may see, by kind and id.
 * @param locale - The shopper's language.
 * @param defaultLocale - The store's language.
 * @returns The menu to render.
 * @see chooseLocalizedText - each title.
 */
export function buildMenuLinks(
  menu: { readonly title: LocalizedTexts; readonly items: readonly MenuItem[] },
  paths: MenuTargetPaths,
  locale: string,
  defaultLocale: string,
): StorefrontMenu {
  const readTitle = (texts: LocalizedTexts) =>
    chooseLocalizedText(texts, locale, defaultLocale) ?? '';
  const buildLink = (
    entry: { readonly title: LocalizedTexts; readonly link: MenuLink },
    children: readonly StorefrontMenuItem[],
  ): StorefrontMenuItem | null => {
    const { link } = entry;
    const title = readTitle(entry.title);
    if (link.type === 'url') {
      const external = /^https?:/u.test(link.url);
      return { title, url: link.url, localized: false, external, children };
    }
    if (link.type === 'home' || link.type === 'search') {
      const url = link.type === 'home' ? '/' : '/search';
      return { title, url, localized: true, external: false, children };
    }
    if (!('id' in link)) return null;
    const path = paths[link.type].get(link.id);
    return path === undefined
      ? null
      : { title, url: path, localized: true, external: false, children };
  };
  return {
    title: readTitle(menu.title),
    items: menu.items.flatMap((item) => {
      const children = item.children.flatMap((child) => buildLink(child, []) ?? []);
      return buildLink(item, children) ?? [];
    }),
  };
}
