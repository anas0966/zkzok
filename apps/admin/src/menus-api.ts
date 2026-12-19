/**
 * GraphQL operations of the navigation menus screen (96; P3-06c), typed from the API's
 * schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { buildOnlineStoreQueryKey } from './online-store-api.ts';

const MENU_FIELDS = parseGraphql(`
  fragment MenuFields on Menu {
    id handle title placement items updatedAt
    targets { type id title }
  }
`);

/** A menu as the screen reads it (texts by language, items as JSON). */
export type MenuRecord = ResultOf<typeof MENU_FIELDS>;

const MENUS = parseGraphql(
  `query Menus($storeId: ID!) { menus(storeId: $storeId) { ...MenuFields } }`,
  [MENU_FIELDS],
);

const CREATE_MENU = parseGraphql(
  `mutation CreateMenu($storeId: ID!, $input: MenuInput!) {
    createMenu(storeId: $storeId, input: $input) { ...MenuFields }
  }`,
  [MENU_FIELDS],
);

const UPDATE_MENU = parseGraphql(
  `mutation UpdateMenu($storeId: ID!, $id: ID!, $input: MenuInput!) {
    updateMenu(storeId: $storeId, id: $id, input: $input) { ...MenuFields }
  }`,
  [MENU_FIELDS],
);

const DELETE_MENU = parseGraphql(`
  mutation DeleteMenu($storeId: ID!, $id: ID!) { deleteMenu(storeId: $storeId, id: $id) }
`);

/** What saving a menu sends. */
export type MenuSaveInput = VariablesOf<typeof CREATE_MENU>['input'];

/** Where a menu shows. */
export type MenuPlacementValue = MenuRecord['placement'];

/**
 * The query key of the store's menus.
 *
 * @param storeId - The store.
 * @returns The key.
 * @see buildOnlineStoreQueryKey - the online store's keys.
 */
export function buildMenuQueryKey(storeId: string): unknown[] {
  return buildOnlineStoreQueryKey(storeId, 'menus');
}

/**
 * Reads the store's menus, oldest first (96).
 *
 * @param storeId - The store.
 * @returns The menus.
 */
export async function requestMenus(storeId: string): Promise<readonly MenuRecord[]> {
  return (await requestGraphql(MENUS, { storeId })).menus;
}

/**
 * Creates a menu, or saves an existing one.
 *
 * @param storeId - The store.
 * @param menuId - The menu, or null for a new one.
 * @param input - Its name, place and items.
 * @returns The saved menu.
 * @throws GraphqlRequestError naming the field the API refused.
 */
export async function saveMenu(
  storeId: string,
  menuId: string | null,
  input: MenuSaveInput,
): Promise<MenuRecord> {
  return menuId
    ? (await requestGraphql(UPDATE_MENU, { storeId, id: menuId, input })).updateMenu
    : (await requestGraphql(CREATE_MENU, { storeId, input })).createMenu;
}

/**
 * Deletes a menu.
 *
 * @param storeId - The store.
 * @param menuId - The menu.
 * @returns True once deleted.
 */
export async function deleteStoreMenu(storeId: string, menuId: string): Promise<boolean> {
  return (await requestGraphql(DELETE_MENU, { storeId, id: menuId })).deleteMenu;
}
