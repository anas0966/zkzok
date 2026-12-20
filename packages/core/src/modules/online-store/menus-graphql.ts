/**
 * Navigation menus in the admin GraphQL API (P3-06c, screen 96): the list, one menu, saving
 * and deleting (recorded in the activity log). Menus belong to the `onlineStore` area (P3-10),
 * as the theme and pages do.
 * @module online-store
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import { MENU_PLACEMENTS, type MenuInput } from './menu-rules.ts';
import {
  createMenu,
  deleteMenu,
  findMenu,
  listMenus,
  updateMenu,
  type Menu,
  type MenuTarget,
} from './menus.ts';

const MenuPlacementEnum = builder.enumType('MenuPlacement', {
  description: 'Where a menu shows in the theme: the header, a footer column, or nowhere.',
  values: MENU_PLACEMENTS,
});

const MenuTargetType = builder.objectRef<MenuTarget>('MenuTarget').implement({
  description: 'What a link points at, named for the editor.',
  fields: (t) => ({
    type: t.exposeString('type', { description: '`collection`, `product` or `page`.' }),
    id: t.exposeID('id'),
    title: t.exposeString('title'),
  }),
});

const MenuType = builder.objectRef<Menu>('Menu').implement({
  description: 'A navigation menu of the online store (screen 96).',
  fields: (t) => ({
    id: t.exposeID('id'),
    handle: t.exposeString('handle'),
    title: t.field({
      type: 'JSON',
      description: 'Its name by language; the footer shows it above its column.',
      resolve: (menu) => menu.title,
    }),
    placement: t.field({ type: MenuPlacementEnum, resolve: (menu) => menu.placement }),
    items: t.field({
      type: 'JSON',
      description:
        'Its items: `{ title: { ar, en }, link: { type, id | url }, children: [...] }`, one level of children.',
      resolve: (menu) => menu.items,
    }),
    targets: t.field({
      type: [MenuTargetType],
      description: 'What its links point at; a link whose target is gone has none.',
      resolve: (menu) => menu.targets,
    }),
    createdAt: t.field({ type: 'DateTime', resolve: (menu) => menu.createdAt }),
    updatedAt: t.field({ type: 'DateTime', resolve: (menu) => menu.updatedAt }),
  }),
});

const MenuInputType = builder.inputType('MenuInput', {
  fields: (t) => ({
    title: t.field({ type: 'JSON', required: true, description: 'Its name by language.' }),
    placement: t.field({ type: MenuPlacementEnum, required: true }),
    items: t.field({ type: 'JSON', required: true, description: 'Its items, as `Menu.items`.' }),
  }),
});

/**
 * Turns the GraphQL input into the service's: the JSON parts go as sent for the service to
 * check.
 *
 * @param input - As GraphQL parsed it.
 * @returns The service's input.
 */
function convertMenuInput(input: typeof MenuInputType.$inferInput): MenuInput {
  return {
    title: input.title as MenuInput['title'],
    placement: input.placement,
    items: input.items as MenuInput['items'],
  };
}

/**
 * Adds the menu queries and mutations to the schema.
 *
 * @see registerOnlineStoreGraphql - its caller.
 */
export function registerMenuGraphql(): void {
  const readScope = requireStoreArea('onlineStore', 'view');
  const writeScope = requireStoreArea('onlineStore', 'edit');
  builder.queryFields((t) => ({
    menus: t.field({
      type: [MenuType],
      description: 'The store’s menus, oldest first (screen 96).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listMenus(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    menu: t.field({
      type: MenuType,
      description: 'One menu, for the editor.',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return findMenu(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    createMenu: t.field({
      type: MenuType,
      description: 'Creates a menu; a header menu takes the header from any other.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: MenuInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        const signedIn = requireViewer(context);
        return createMenu(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          convertMenuInput(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    updateMenu: t.field({
      type: MenuType,
      description: 'Saves a menu as sent; the store shows it at once.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        input: t.arg({ type: MenuInputType, required: true }),
      },
      resolve: (_root, { storeId, id, input }, context) => {
        const signedIn = requireViewer(context);
        return updateMenu(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          id,
          convertMenuInput(input),
        ).catch(rethrowAsGraphqlError);
      },
    }),
    deleteMenu: t.boolean({
      description: 'Deletes a menu. Recorded in the activity log.',
      authScopes: writeScope,
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, id }, context) => {
        await runStoreAudited(
          context,
          storeId,
          (client, userId) => deleteMenu(client, userId, storeId, id),
          ({ title }) => ({ action: 'onlineStore.menusDeleted', details: { name: title } }),
        );
        return true;
      },
    }),
  }));
}
