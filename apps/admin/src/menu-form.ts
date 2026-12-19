/**
 * The menu editor's form (P3-06c, screen 96): a menu's name and place, its items with one
 * level of children, the moves the editor offers (up, down, in under the item before, out
 * after its parent), and the input it sends. Every change returns a new form.
 * @module admin
 */
import { filterFilledTexts, readPageTexts, type PageTexts } from './content-page-form.ts';
import type { MenuPlacementValue, MenuSaveInput } from './menus-api.ts';
import type { ProductFormErrors } from './product-editor/form.ts';

/** Where an item goes, as the editor holds it. */
export type MenuLinkForm =
  | { readonly type: 'home' | 'search' }
  | { readonly type: 'collection' | 'product' | 'page'; readonly id: string }
  | { readonly type: 'url'; readonly url: string };

/** An item: its title by language, its link, and its children (top items only). */
export interface MenuItemForm {
  /** Keeps the item's row while it moves (React keys); never sent. */
  readonly key: string;
  readonly title: PageTexts;
  readonly link: MenuLinkForm;
  readonly children: readonly MenuItemForm[];
}

/** The editor's form. */
export interface MenuForm {
  readonly title: PageTexts;
  readonly placement: MenuPlacementValue;
  readonly items: readonly MenuItemForm[];
}

/** Where an item sits: a top item, or a child of one. */
export type MenuItemPath = readonly [number] | readonly [number, number];

let nextItemKey = 0;

/**
 * A key for a new item's row.
 *
 * @returns The key.
 */
export function createMenuItemKey(): string {
  nextItemKey += 1;
  return `item-${String(nextItemKey)}`;
}

/**
 * The form of a new menu: no name, no place, no items.
 *
 * @returns The form.
 */
export function createEmptyMenuForm(): MenuForm {
  return { title: {}, placement: 'none', items: [] };
}

/** An item as saved (the API's JSON). */
interface SavedMenuItem {
  readonly title?: unknown;
  readonly link?: unknown;
  readonly children?: readonly SavedMenuItem[];
}

/**
 * Turns a saved item into the form's, with a fresh key.
 *
 * @param item - The item as saved.
 * @returns The form's item.
 */
function convertSavedItem(item: SavedMenuItem): MenuItemForm {
  return {
    key: createMenuItemKey(),
    title: readPageTexts(item.title),
    link: (item.link ?? { type: 'home' }) as MenuLinkForm,
    children: (item.children ?? []).map(convertSavedItem),
  };
}

/**
 * Turns a saved menu into the editor's form.
 *
 * @param menu - The menu as the API sends it.
 * @param menu.title - Its name by language.
 * @param menu.placement - Where it shows.
 * @param menu.items - Its items (JSON).
 * @returns The form.
 */
export function convertMenuToForm(menu: {
  readonly title: unknown;
  readonly placement: MenuPlacementValue;
  readonly items: unknown;
}): MenuForm {
  return {
    title: readPageTexts(menu.title),
    placement: menu.placement,
    items: Array.isArray(menu.items) ? (menu.items as SavedMenuItem[]).map(convertSavedItem) : [],
  };
}

/**
 * Reads an item.
 *
 * @param form - The form.
 * @param path - Where it sits.
 * @returns The item, or undefined when there is none.
 */
export function readMenuItem(form: MenuForm, path: MenuItemPath): MenuItemForm | undefined {
  const top = form.items[path[0]];
  return path.length === 1 ? top : top?.children[path[1]];
}

/**
 * Replaces the items at one level: the top, or a top item's children.
 *
 * @param form - The form.
 * @param parent - The top item whose children change, or null for the top.
 * @param change - Turns the level's items into its new ones.
 * @returns The new form.
 */
function updateMenuLevel(
  form: MenuForm,
  parent: number | null,
  change: (items: readonly MenuItemForm[]) => readonly MenuItemForm[],
): MenuForm {
  if (parent === null) return { ...form, items: change(form.items) };
  return {
    ...form,
    items: form.items.map((item, index) =>
      index === parent ? { ...item, children: change(item.children) } : item,
    ),
  };
}

/**
 * Saves an item: a new one at the end of the top, or an edited one where it sits (its
 * children kept).
 *
 * @param form - The form.
 * @param path - Where the edited item sits, or null for a new one.
 * @param item - The item.
 * @returns The new form.
 */
export function writeMenuItem(
  form: MenuForm,
  path: MenuItemPath | null,
  item: MenuItemForm,
): MenuForm {
  if (path === null) return { ...form, items: [...form.items, item] };
  const parent = path.length === 2 ? path[0] : null;
  const index = path.length === 2 ? path[1] : path[0];
  return updateMenuLevel(form, parent, (items) =>
    items.map((existing, position) =>
      position === index ? { ...item, children: existing.children } : existing,
    ),
  );
}

/**
 * Removes an item (a top item's children go with it).
 *
 * @param form - The form.
 * @param path - Where it sits.
 * @returns The new form.
 */
export function removeMenuItem(form: MenuForm, path: MenuItemPath): MenuForm {
  const parent = path.length === 2 ? path[0] : null;
  const index = path.length === 2 ? path[1] : path[0];
  return updateMenuLevel(form, parent, (items) =>
    items.filter((_, position) => position !== index),
  );
}

/**
 * Moves an item one place up or down among its siblings.
 *
 * @param form - The form.
 * @param path - Where it sits.
 * @param offset - -1 up, 1 down.
 * @returns The new form, or the same form when it cannot move that way.
 */
export function moveMenuItem(form: MenuForm, path: MenuItemPath, offset: -1 | 1): MenuForm {
  const parent = path.length === 2 ? path[0] : null;
  const index = path.length === 2 ? path[1] : path[0];
  const siblings = parent === null ? form.items : (form.items[parent]?.children ?? []);
  const target = index + offset;
  if (target < 0 || target >= siblings.length) return form;
  return updateMenuLevel(form, parent, (items) => {
    const next = [...items];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(target, 0, moved);
    return next;
  });
}

/**
 * Puts a top item under the one before it, as its last child. An item with children of its
 * own, or the first item, stays where it is (one level only).
 *
 * @param form - The form.
 * @param path - Where it sits.
 * @returns The new form, or the same form when it cannot nest.
 */
export function moveMenuItemUnder(form: MenuForm, path: MenuItemPath): MenuForm {
  if (path.length !== 1) return form;
  const [index] = path;
  const item = form.items[index];
  if (!item || index === 0 || item.children.length > 0) return form;
  return {
    ...form,
    items: form.items.flatMap((existing, position) => {
      if (position === index) return [];
      if (position === index - 1) return [{ ...existing, children: [...existing.children, item] }];
      return [existing];
    }),
  };
}

/**
 * Takes a child out of its parent, right after it at the top.
 *
 * @param form - The form.
 * @param path - Where it sits.
 * @returns The new form, or the same form for a top item.
 */
export function moveMenuItemOut(form: MenuForm, path: MenuItemPath): MenuForm {
  if (path.length !== 2) return form;
  const [parent, index] = path;
  const child = form.items[parent]?.children[index];
  if (!child) return form;
  return {
    ...form,
    items: form.items.flatMap((existing, position) =>
      position === parent
        ? [{ ...existing, children: existing.children.filter((_, at) => at !== index) }, child]
        : [existing],
    ),
  };
}

/** An item as the API takes it. */
interface MenuItemInput {
  readonly title: Record<string, string>;
  readonly link: MenuLinkForm;
  readonly children?: readonly MenuItemInput[];
}

/**
 * Turns an item into what the API saves: filled titles, a trimmed address.
 *
 * @param item - The item.
 * @param withChildren - Whether it is a top item (its children are sent).
 * @returns The item to send.
 */
function convertMenuItemToInput(item: MenuItemForm, withChildren: boolean): MenuItemInput {
  const link =
    item.link.type === 'url' ? { type: 'url' as const, url: item.link.url.trim() } : item.link;
  return {
    title: filterFilledTexts(item.title),
    link,
    ...(withChildren
      ? { children: item.children.map((child) => convertMenuItemToInput(child, false)) }
      : {}),
  };
}

/**
 * Checks the form and turns it into what the API saves: the menu and each item need a title
 * in the store's language.
 *
 * @param form - The form.
 * @param defaultLanguage - The store's language.
 * @returns The input, or the problems by field (`items.0.title.ar`), as the server names them.
 */
export function convertMenuFormToInput(
  form: MenuForm,
  defaultLanguage: string,
): { readonly input: MenuSaveInput } | { readonly errors: ProductFormErrors } {
  const title = filterFilledTexts(form.title);
  if (!title[defaultLanguage]) return { errors: { [`title.${defaultLanguage}`]: 'required' } };
  const items = form.items.map((item) => convertMenuItemToInput(item, true));
  for (const [index, item] of items.entries()) {
    const paths = [
      { path: `items.${String(index)}`, texts: item.title },
      ...(item.children ?? []).map((child, childIndex) => ({
        path: `items.${String(index)}.children.${String(childIndex)}`,
        texts: child.title,
      })),
    ];
    const missing = paths.find((entry) => !entry.texts[defaultLanguage]);
    if (missing) return { errors: { [`${missing.path}.title.${defaultLanguage}`]: 'required' } };
  }
  return { input: { title, placement: form.placement, items } };
}
