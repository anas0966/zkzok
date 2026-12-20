// Navigation menus against the real test database (docs/tasks/P3-06c-navigation-menus.md):
// saving items with links by id to the store's own collections, products and pages; safe
// custom links; one header menu and up to three footer columns; permissions and archived
// stores; and what shoppers get (titles in their language, links they may follow only).
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createCollection,
  createProduct,
  setCollectionsPublished,
} from '../src/modules/catalog/index.ts';
import {
  createContentPage,
  createMenu,
  deleteMenu,
  findMenu,
  listMenus,
  MENU_LIMITS,
  MenuError,
  readOnlineStore,
  updateMenu,
} from '../src/modules/online-store/index.ts';
import { archiveStore } from '../src/modules/stores/index.ts';
import { imgproxy } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const shop = { database: client, urls: imgproxy };

/**
 * Runs a menu call and returns the error it throws.
 *
 * @param work - The call.
 * @returns The error's code and field.
 */
async function catchMenuError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof MenuError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a MenuError');
}

/**
 * A store with a visible collection, an active product, a visible page and a hidden page.
 *
 * @returns The store and the targets' ids.
 */
async function createStoreWithTargets() {
  const store = await createCatalogStore();
  const { owner, storeId } = store;
  const linen = await createCollection(client, owner, storeId, {
    title: 'Linen',
    kind: 'manual',
  });
  const shirt = await createProduct(client, owner, storeId, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ priceMinor: 25000 }],
  });
  const about = await createContentPage(client, owner, storeId, {
    title: { ar: 'من نحن' },
    handle: 'about',
  });
  const hidden = await createContentPage(client, owner, storeId, {
    title: { ar: 'مخفية' },
    handle: 'hidden',
    published: false,
  });
  return {
    ...store,
    collectionId: linen.collection.id,
    productId: shirt.product.id,
    pageId: about.id,
    hiddenPageId: hidden.id,
  };
}

describe('saving menus', () => {
  it('keeps items with links by id, titles per language and one level of children', async () => {
    const { owner, storeId, collectionId, productId, pageId } = await createStoreWithTargets();
    const menu = await createMenu(client, owner, storeId, {
      title: { ar: 'القائمة الرئيسية', en: 'Main menu' },
      placement: 'header',
      items: [
        { title: { ar: 'الرئيسية' }, link: { type: 'home' } },
        {
          title: { ar: 'كتان', en: 'Linen' },
          link: { type: 'collection', id: collectionId },
          children: [
            { title: { ar: 'قميص' }, link: { type: 'product', id: productId } },
            { title: { ar: 'تخفيضات' }, link: { type: 'url', url: '/search?q=sale' } },
          ],
        },
        { title: { ar: 'من نحن' }, link: { type: 'page', id: pageId } },
        { title: { ar: 'إنستغرام' }, link: { type: 'url', url: 'https://instagram.com/x' } },
      ],
    });
    expect(menu).toMatchObject({ handle: 'القائمة-الرئيسية', placement: 'header' });
    expect(menu.items[1]?.children).toHaveLength(2);
    // The admin sees what each link points at.
    expect(menu.targets).toEqual(
      expect.arrayContaining([
        { type: 'collection', id: collectionId, title: 'Linen' },
        { type: 'product', id: productId, title: 'Linen Shirt' },
        { type: 'page', id: pageId, title: 'من نحن' },
      ]),
    );
    expect(await findMenu(client, owner, storeId, menu.id)).toEqual(menu);
    expect((await listMenus(client, owner, storeId)).map((entry) => entry.id)).toEqual([menu.id]);
  });

  it('refuses unsafe links, deeper levels, other stores’ targets and missing titles', async () => {
    const { owner, storeId } = await createStoreWithTargets();
    const other = await createStoreWithTargets();
    const save = (items: unknown) =>
      createMenu(client, owner, storeId, {
        title: { ar: 'قائمة' },
        placement: 'none',
        items: items as never,
      });
    // `/\` reads as `//` in browsers: a link that looks local but leaves the store (P3-11).
    for (const url of [
      'javascript:alert(1)',
      '//evil.test/x',
      '/\\evil.test/x',
      'data:text/html,x',
      'ftp://x',
    ]) {
      expect(
        await catchMenuError(save([{ title: { ar: 'x' }, link: { type: 'url', url } }])),
      ).toEqual(['VALIDATION', 'items.0.link.url']);
    }
    expect(
      await catchMenuError(
        save([
          {
            title: { ar: 'أ' },
            link: { type: 'home' },
            children: [{ title: { ar: 'ب' }, link: { type: 'home' }, children: [] }],
          },
        ]),
      ),
    ).toEqual(['VALIDATION', 'items.0.children.0']);
    expect(
      await catchMenuError(
        save([
          { title: { ar: 'أ' }, link: { type: 'home' } },
          { title: { ar: 'ب' }, link: { type: 'collection', id: other.collectionId } },
        ]),
      ),
    ).toEqual(['VALIDATION', 'items.1.link.id']);
    expect(await catchMenuError(save([{ title: { en: 'Home' }, link: { type: 'home' } }]))).toEqual(
      ['VALIDATION', 'items.0.title.ar'],
    );
    expect(
      await catchMenuError(
        save(
          Array.from({ length: MENU_LIMITS.items + 1 }, () => ({
            title: { ar: 'x' },
            link: { type: 'home' },
          })),
        ),
      ),
    ).toEqual(['VALIDATION', 'items']);
  });

  it('keeps one header menu and up to three footer columns', async () => {
    const { owner, storeId } = await createCatalogStore();
    const save = (name: string, placement: 'header' | 'footer') =>
      createMenu(client, owner, storeId, { title: { ar: name }, placement, items: [] });
    const first = await save('أولى', 'header');
    const second = await save('ثانية', 'header');
    // The header moves to the newest; the other keeps no place.
    expect((await findMenu(client, owner, storeId, first.id)).placement).toBe('none');
    expect(second.placement).toBe('header');
    await save('عمود 1', 'footer');
    await save('عمود 2', 'footer');
    const third = await save('عمود 3', 'footer');
    expect(await catchMenuError(save('عمود 4', 'footer'))).toEqual(['VALIDATION', 'placement']);
    // A footer menu keeps its own place when saved again.
    await updateMenu(client, owner, storeId, third.id, {
      title: { ar: 'عمود 3' },
      placement: 'footer',
      items: [],
    });
  });

  it('lets settings viewers read, only editors write, and nobody write in an archived store', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const menu = await createMenu(client, owner, storeId, {
      title: { ar: 'قائمة' },
      placement: 'none',
      items: [],
    });
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect(await listMenus(client, manager, storeId)).toHaveLength(1);
    expect((await catchMenuError(deleteMenu(client, manager, storeId, menu.id)))[0]).toBe(
      'FORBIDDEN',
    );
    expect((await catchMenuError(findMenu(client, owner, storeId, randomUUID())))[0]).toBe(
      'NOT_FOUND',
    );
    await archiveStore(client, owner, storeId);
    expect((await catchMenuError(deleteMenu(client, owner, storeId, menu.id)))[0]).toBe('ARCHIVED');
  });
});

describe('menus in the store', () => {
  it('gives shoppers the header and footer menus with links they may follow', async () => {
    const { owner, storeId, collectionId, productId, pageId, hiddenPageId } =
      await createStoreWithTargets();
    await createMenu(client, owner, storeId, {
      title: { ar: 'الرئيسية' },
      placement: 'header',
      items: [
        {
          title: { ar: 'كتان', en: 'Linen' },
          link: { type: 'collection', id: collectionId },
          children: [
            { title: { ar: 'قميص' }, link: { type: 'product', id: productId } },
            { title: { ar: 'مخفية' }, link: { type: 'page', id: hiddenPageId } },
          ],
        },
        { title: { ar: 'إنستغرام' }, link: { type: 'url', url: 'https://instagram.com/x' } },
      ],
    });
    await createMenu(client, owner, storeId, {
      title: { ar: 'المساعدة', en: 'Help' },
      placement: 'footer',
      items: [
        { title: { ar: 'من نحن' }, link: { type: 'page', id: pageId } },
        { title: { ar: 'بحث' }, link: { type: 'search' } },
      ],
    });
    const store = await readOnlineStore(shop, storeId, { locale: 'en' });
    expect(store?.menus).toEqual({
      header: {
        title: 'الرئيسية',
        items: [
          {
            title: 'Linen',
            url: '/collections/linen',
            localized: true,
            external: false,
            // The hidden page drops; the product stays.
            children: [
              {
                title: 'قميص',
                url: '/products/linen-shirt',
                localized: true,
                external: false,
                children: [],
              },
            ],
          },
          {
            title: 'إنستغرام',
            url: 'https://instagram.com/x',
            localized: false,
            external: true,
            children: [],
          },
        ],
      },
      footer: [
        {
          title: 'Help',
          items: [
            {
              title: 'من نحن',
              url: '/pages/about',
              localized: true,
              external: false,
              children: [],
            },
            { title: 'بحث', url: '/search', localized: true, external: false, children: [] },
          ],
        },
      ],
    });
    // A hidden collection drops with its children.
    await setCollectionsPublished(client, owner, storeId, [collectionId], false);
    const later = await readOnlineStore(shop, storeId);
    expect(later?.menus.header?.items.map((item) => item.title)).toEqual(['إنستغرام']);
  });

  it('has no menus before any is saved', async () => {
    const { storeId } = await createCatalogStore();
    expect((await readOnlineStore(shop, storeId))?.menus).toEqual({ header: null, footer: [] });
  });
});
