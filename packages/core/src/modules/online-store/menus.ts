/**
 * A store's navigation menus (P3-06c, screen 96): listing, reading, saving (with links checked
 * against the store's own collections, products and pages, one header menu and up to three
 * footer columns) and deleting; and reading them for shoppers with the links they may follow.
 * Reading needs `settings: view`, writing `settings: edit`, and nothing is written in an
 * archived store.
 * @module online-store
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import { createProductHandle, findFreeHandle, listLinkTargets } from '../catalog/index.ts';
import type { RequiredAccess } from '../permissions/index.ts';
import { resolveOnlineStoreScope } from './localized-texts.ts';
import {
  buildMenuLinks,
  checkMenuLanguages,
  listMenuTargetIds,
  MENU_LIMITS,
  MenuError,
  parseMenuInput,
  type MenuInput,
  type MenuItem,
  type MenuPlacement,
  type MenuTargetIds,
  type ParsedMenu,
  type StorefrontMenu,
} from './menu-rules.ts';
import { storeMenus, storePages, type LocalizedTexts } from './schema.ts';

/** What a link points at, as the editor names it. */
export interface MenuTarget {
  readonly type: 'collection' | 'product' | 'page';
  readonly id: string;
  readonly title: string;
}

/** A menu as the editor reads it. */
export interface Menu {
  readonly id: string;
  readonly handle: string;
  readonly title: LocalizedTexts;
  readonly placement: MenuPlacement;
  readonly items: readonly MenuItem[];
  /** What its links point at; a link whose target is gone has none here. */
  readonly targets: readonly MenuTarget[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The menus shoppers see: the header's, and the footer's columns in order. */
export interface StorefrontMenus {
  readonly header: StorefrontMenu | null;
  readonly footer: readonly StorefrontMenu[];
}

/** A menu row as read. */
type MenuRow = typeof storeMenus.$inferSelect;

/**
 * Checks the person's access to the store's menus.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to write.
 * @returns The store's tenant context and languages.
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
async function requireMenuAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
) {
  const scope = await resolveOnlineStoreScope(client, userId, storeId, required);
  if (typeof scope === 'string') throw new MenuError(scope);
  return scope;
}

/**
 * Reads what links point at, in whatever context the transaction is: the store's own names
 * every item, the public one only those shoppers may see.
 *
 * @param tx - The store's transaction, or a public store transaction.
 * @param ids - The ids by kind.
 * @param defaultLanguage - The store's language, for pages' titles.
 * @returns The items found, with their handles.
 */
async function readMenuTargets(
  tx: TenantTransaction,
  ids: MenuTargetIds,
  defaultLanguage: string,
): Promise<(MenuTarget & { readonly handle: string })[]> {
  const pageIds = [...ids.page.keys()];
  const [catalog, pages] = await Promise.all([
    listLinkTargets(tx, {
      collectionIds: [...ids.collection.keys()],
      productIds: [...ids.product.keys()],
    }),
    pageIds.length > 0
      ? tx
          .select({ id: storePages.id, handle: storePages.handle, title: storePages.title })
          .from(storePages)
          .where(inArray(storePages.id, pageIds))
      : [],
  ]);
  return [
    ...[...catalog.collections].map(([id, target]) => ({
      type: 'collection' as const,
      id,
      ...target,
    })),
    ...[...catalog.products].map(([id, target]) => ({ type: 'product' as const, id, ...target })),
    ...pages.map((page) => ({
      type: 'page' as const,
      id: page.id,
      handle: page.handle,
      title: page.title[defaultLanguage] ?? page.handle,
    })),
  ];
}

/**
 * Turns menu rows into what the editor reads, with what their links point at.
 *
 * @param tx - The store's transaction.
 * @param rows - The menus.
 * @param defaultLanguage - The store's language.
 * @returns The menus.
 */
async function describeMenus(
  tx: TenantTransaction,
  rows: readonly MenuRow[],
  defaultLanguage: string,
): Promise<Menu[]> {
  const items = rows.map((row) => row.items as MenuItem[]);
  const targets = await readMenuTargets(tx, listMenuTargetIds(items), defaultLanguage);
  return rows.map((row, index) => {
    const own = listMenuTargetIds([items[index] ?? []]);
    return {
      id: row.id,
      handle: row.handle,
      title: row.title,
      placement: row.placement as MenuPlacement,
      items: items[index] ?? [],
      targets: targets
        .filter((target) => own[target.type].has(target.id))
        .map(({ type, id, title }) => ({ type, id, title })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

/**
 * Reads one of the store's menus.
 *
 * @param tx - The store's transaction.
 * @param menuId - The menu.
 * @param defaultLanguage - The store's language.
 * @returns The menu.
 * @throws MenuError `NOT_FOUND` when the store has no such menu.
 */
async function requireMenu(
  tx: TenantTransaction,
  menuId: string,
  defaultLanguage: string,
): Promise<Menu> {
  const rows = await tx.select().from(storeMenus).where(eq(storeMenus.id, menuId));
  const [menu] = await describeMenus(tx, rows, defaultLanguage);
  if (!menu) throw new MenuError('NOT_FOUND');
  return menu;
}

/**
 * Checks what a menu links to exists in the store, and makes room for its place: the header
 * moves to it from another menu; the footer takes at most three columns.
 *
 * @param tx - The store's transaction.
 * @param menu - The checked input.
 * @param ownId - The menu being saved again, if any.
 * @throws MenuError `VALIDATION` (`items.1.link.id`, `placement`).
 */
async function checkMenuContents(
  tx: TenantTransaction,
  menu: ParsedMenu,
  ownId: string | null,
): Promise<void> {
  const ids = listMenuTargetIds([menu.items]);
  const found = await readMenuTargets(tx, ids, '');
  for (const type of ['collection', 'product', 'page'] as const) {
    for (const [id, path] of ids[type]) {
      if (!found.some((target) => target.type === type && target.id === id)) {
        throw new MenuError('VALIDATION', path);
      }
    }
  }
  const others = ownId ? ne(storeMenus.id, ownId) : undefined;
  if (menu.placement === 'header') {
    await tx
      .update(storeMenus)
      .set({ placement: 'none', updatedAt: new Date() })
      .where(and(eq(storeMenus.placement, 'header'), others));
  }
  if (menu.placement === 'footer') {
    const [footer] = await tx
      .select({ total: count() })
      .from(storeMenus)
      .where(and(eq(storeMenus.placement, 'footer'), others));
    if ((footer?.total ?? 0) >= MENU_LIMITS.footerColumns) {
      throw new MenuError('VALIDATION', 'placement');
    }
  }
}

/**
 * Lists the store's menus, oldest first (the footer's columns in this order).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs onlineStore: view).
 * @param storeId - The store.
 * @returns The menus.
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listMenus(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<Menu[]> {
  const scope = await requireMenuAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, async (tx) =>
    describeMenus(
      tx,
      await tx.select().from(storeMenus).orderBy(asc(storeMenus.createdAt), asc(storeMenus.id)),
      scope.store.defaultLanguage,
    ),
  );
}

/**
 * Reads a menu for the editor.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs onlineStore: view).
 * @param storeId - The store.
 * @param menuId - The menu.
 * @returns The menu.
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findMenu(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  menuId: string,
): Promise<Menu> {
  const scope = await requireMenuAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) =>
    requireMenu(tx, menuId, scope.store.defaultLanguage),
  );
}

/**
 * Creates a menu.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param input - Its name, place and items.
 * @returns The menu.
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `LIMIT_REACHED`.
 * @see updateMenu - saving it again.
 */
export async function createMenu(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: MenuInput,
): Promise<Menu> {
  const scope = await requireMenuAccess(client, userId, storeId, 'edit');
  const parsed = parseMenuInput(input);
  checkMenuLanguages(parsed, scope.store);
  return runInTenantContext(client, scope.context, async (tx) => {
    const [existing] = await tx.select({ total: count() }).from(storeMenus);
    if ((existing?.total ?? 0) >= MENU_LIMITS.perStore) throw new MenuError('LIMIT_REACHED');
    await checkMenuContents(tx, parsed, null);
    const handle = await findFreeHandle(
      tx,
      storeMenus,
      storeId,
      createProductHandle(parsed.title[scope.store.defaultLanguage] ?? ''),
    );
    const [created] = await tx
      .insert(storeMenus)
      .values({
        storeId,
        handle,
        title: parsed.title,
        placement: parsed.placement,
        items: parsed.items,
        updatedBy: userId,
      })
      .returning({ id: storeMenus.id });
    if (!created) throw new Error('Menu was not created.');
    return requireMenu(tx, created.id, scope.store.defaultLanguage);
  });
}

/**
 * Saves a menu as sent (its items are replaced).
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param menuId - The menu.
 * @param input - Its name, place and items.
 * @returns The menu.
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see createMenu - the first save.
 */
export async function updateMenu(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  menuId: string,
  input: MenuInput,
): Promise<Menu> {
  const scope = await requireMenuAccess(client, userId, storeId, 'edit');
  const parsed = parseMenuInput(input);
  checkMenuLanguages(parsed, scope.store);
  return runInTenantContext(client, scope.context, async (tx) => {
    await requireMenu(tx, menuId, scope.store.defaultLanguage);
    await checkMenuContents(tx, parsed, menuId);
    await tx
      .update(storeMenus)
      .set({
        title: parsed.title,
        placement: parsed.placement,
        items: parsed.items,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(storeMenus.id, menuId));
    return requireMenu(tx, menuId, scope.store.defaultLanguage);
  });
}

/**
 * Deletes a menu.
 *
 * @param client - The database client.
 * @param userId - Who deletes it (needs onlineStore: edit).
 * @param storeId - The store.
 * @param menuId - The menu.
 * @returns Its title in the store's language, for the activity log (P3-10).
 * @throws MenuError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 */
export async function deleteMenu(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  menuId: string,
): Promise<{ readonly title: string }> {
  const scope = await requireMenuAccess(client, userId, storeId, 'edit');
  return runInTenantContext(client, scope.context, async (tx) => {
    const [deleted] = await tx
      .delete(storeMenus)
      .where(eq(storeMenus.id, menuId))
      .returning({ title: storeMenus.title });
    if (!deleted) throw new MenuError('NOT_FOUND');
    return { title: deleted.title[scope.store.defaultLanguage] ?? '' };
  });
}

/**
 * Reads the store's menus for a shopper: the header's and the footer's columns, with titles in
 * their language and only the links they may follow.
 *
 * @param tx - A public store transaction.
 * @param locale - The shopper's language.
 * @param defaultLocale - The store's language.
 * @returns The menus.
 * @see buildMenuLinks - each menu's links.
 */
export async function readStoreMenus(
  tx: TenantTransaction,
  locale: string,
  defaultLocale: string,
): Promise<StorefrontMenus> {
  const rows = await tx
    .select()
    .from(storeMenus)
    .where(inArray(storeMenus.placement, ['header', 'footer']))
    .orderBy(asc(storeMenus.createdAt), asc(storeMenus.id));
  const items = rows.map((row) => row.items as MenuItem[]);
  const targets = await readMenuTargets(tx, listMenuTargetIds(items), defaultLocale);
  const paths = {
    collection: new Map<string, string>(),
    product: new Map<string, string>(),
    page: new Map<string, string>(),
  };
  const prefixes = { collection: '/collections/', product: '/products/', page: '/pages/' };
  for (const target of targets) {
    paths[target.type].set(
      target.id,
      `${prefixes[target.type]}${encodeURIComponent(target.handle)}`,
    );
  }
  const menus = rows.map((row, index) => ({
    placement: row.placement,
    menu: buildMenuLinks(
      { title: row.title, items: items[index] ?? [] },
      paths,
      locale,
      defaultLocale,
    ),
  }));
  return {
    header: menus.find((entry) => entry.placement === 'header')?.menu ?? null,
    footer: menus.filter((entry) => entry.placement === 'footer').map((entry) => entry.menu),
  };
}
