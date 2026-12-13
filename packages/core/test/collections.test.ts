// Collections (docs/tasks/P2-06-collections.md): every condition field and operator against
// known products, all / any, orders, manual collections and their store, handles, previews,
// visibility, permissions and deletion.
import { describe, expect, it } from 'vitest';
import {
  CatalogError,
  createCollection,
  createProduct,
  deleteCollections,
  deleteProducts,
  findStoreCollection,
  isCollectionVisible,
  listCollections,
  listMatchingProducts,
  setCollectionsPublished,
  updateCollection,
  type CollectionInput,
  type CollectionRulesInput,
} from '../src/modules/catalog/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

// The error a catalog call throws.
async function catchCatalogError(work: Promise<unknown>): Promise<CatalogError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CatalogError) return error;
    throw error;
  }
  throw new Error('expected a CatalogError');
}

// A store with three known products (prices in JOD minor units).
async function createStoreWithProducts() {
  const store = await createCatalogStore();
  const add = (
    title: string,
    fields: {
      productType?: string;
      vendor?: string;
      tags?: string[];
      price: number;
      compareAt?: number;
    },
  ) =>
    createProduct(client, store.owner, store.storeId, {
      title,
      productType: fields.productType ?? null,
      vendor: fields.vendor ?? null,
      tags: fields.tags ?? [],
      variants: [{ priceMinor: fields.price, compareAtPriceMinor: fields.compareAt ?? null }],
    });
  const shirt = await add('Linen Shirt', {
    productType: 'Shirts',
    vendor: 'Atelier',
    tags: ['Linen', 'summer'],
    price: 25_000,
    compareAt: 30_000,
  });
  const trousers = await add('Linen Trousers', {
    productType: 'Trousers',
    vendor: 'Nordic',
    tags: ['linen'],
    price: 59_000,
  });
  const cap = await add('Wool Cap', { vendor: '100%_Wool', tags: ['winter'], price: 12_000 });
  return {
    ...store,
    ids: { shirt: shirt.product.id, trousers: trousers.product.id, cap: cap.product.id },
  };
}

describe('automated collection conditions', () => {
  it('selects products by each field and operator, ignoring case', async () => {
    const { owner, storeId, ids } = await createStoreWithProducts();
    const titles = async (rules: CollectionRulesInput) =>
      (
        await listMatchingProducts(client, owner, storeId, { sortOrder: 'title_asc', ...rules }, 50)
      ).items
        .map((item) => item.id)
        .sort();
    const by = (field: string, operator: string, value = '') =>
      titles({ conditions: [{ field, operator, value }] as CollectionRulesInput['conditions'] });
    const sorted = (...list: string[]) => [...list].sort();

    expect(await by('title', 'equals', 'linen shirt')).toEqual([ids.shirt]);
    expect(await by('title', 'not_equals', 'linen shirt')).toEqual(sorted(ids.trousers, ids.cap));
    expect(await by('title', 'contains', 'LINEN')).toEqual(sorted(ids.shirt, ids.trousers));
    expect(await by('title', 'not_contains', 'linen')).toEqual([ids.cap]);
    expect(await by('title', 'starts_with', 'wool')).toEqual([ids.cap]);
    expect(await by('title', 'ends_with', 'trousers')).toEqual([ids.trousers]);
    // A product without a type does not equal one, and is "not equal" to it.
    expect(await by('product_type', 'equals', 'shirts')).toEqual([ids.shirt]);
    expect(await by('product_type', 'not_equals', 'shirts')).toEqual(sorted(ids.trousers, ids.cap));
    // Pattern characters in the value are literal.
    expect(await by('vendor', 'contains', '%_')).toEqual([ids.cap]);
    expect(await by('vendor', 'contains', '_')).toEqual([ids.cap]);
    expect(await by('tag', 'equals', 'LINEN')).toEqual(sorted(ids.shirt, ids.trousers));
    expect(await by('tag', 'not_equals', 'linen')).toEqual([ids.cap]);
    expect(await by('price', 'greater_than', '25000')).toEqual([ids.trousers]);
    expect(await by('price', 'less_than', '25000')).toEqual([ids.cap]);
    expect(await by('price', 'equals', '25000')).toEqual([ids.shirt]);
    expect(await by('compare_at_price', 'is_set')).toEqual([ids.shirt]);
    expect(await by('compare_at_price', 'is_not_set')).toEqual(sorted(ids.trousers, ids.cap));
    expect(await by('created_at', 'after', '2000-01-01')).toHaveLength(3);
    expect(await by('created_at', 'before', '2000-01-01')).toEqual([]);

    const both = [
      { field: 'tag', operator: 'equals', value: 'linen' },
      { field: 'price', operator: 'less_than', value: '30000' },
    ] as CollectionRulesInput['conditions'];
    expect(await titles({ match: 'all', conditions: both })).toEqual([ids.shirt]);
    expect(await titles({ match: 'any', conditions: both })).toEqual(
      sorted(ids.shirt, ids.trousers, ids.cap),
    );
  });

  it('orders products and refuses conditions that do not fit', async () => {
    const { owner, storeId, ids } = await createStoreWithProducts();
    const order = async (sortOrder: CollectionRulesInput['sortOrder']) =>
      (
        await listMatchingProducts(
          client,
          owner,
          storeId,
          { sortOrder, conditions: [{ field: 'price', operator: 'greater_than', value: '0' }] },
          2,
        )
      ).items.map((item) => item.id);
    expect(await order('title_asc')).toEqual([ids.shirt, ids.trousers]);
    expect(await order('title_desc')).toEqual([ids.cap, ids.trousers]);
    expect(await order('price_asc')).toEqual([ids.cap, ids.shirt]);
    expect(await order('price_desc')).toEqual([ids.trousers, ids.shirt]);
    expect(await order('created_desc')).toEqual([ids.cap, ids.trousers]);
    expect(await order('created_asc')).toEqual([ids.shirt, ids.trousers]);
    const preview = await listMatchingProducts(
      client,
      owner,
      storeId,
      { conditions: [{ field: 'tag', operator: 'equals', value: 'linen' }] },
      1,
    );
    expect(preview.total).toBe(2);
    expect(preview.items[0]).toMatchObject({ title: 'Linen Trousers', minPriceMinor: 59_000 });

    const refusals: [CollectionRulesInput['conditions'], string][] = [
      [[{ field: 'tag', operator: 'contains', value: 'x' }], 'conditions.0.operator'],
      [[{ field: 'price', operator: 'less_than', value: '12.5' }], 'conditions.0.value'],
      [[{ field: 'created_at', operator: 'after', value: 'yesterday' }], 'conditions.0.value'],
      [[{ field: 'title', operator: 'equals', value: '  ' }], 'conditions.0.value'],
      [[{ field: 'stock' as 'title', operator: 'equals', value: '1' }], 'conditions.0.field'],
    ];
    for (const [conditions, field] of refusals) {
      const refused = await catchCatalogError(
        listMatchingProducts(client, owner, storeId, { conditions }, 5),
      );
      expect([refused.code, refused.field]).toEqual(['VALIDATION', field]);
    }
  });
});

describe('collections', () => {
  it('creates an automated collection, lists it with its count, and saves it again', async () => {
    const { owner, storeId, ids } = await createStoreWithProducts();
    const input: CollectionInput = {
      title: 'Linen',
      descriptionHtml: '<p onclick="x()">Breathable</p>',
      kind: 'automated',
      conditions: [{ field: 'tag', operator: 'equals', value: 'linen' }],
      sortOrder: 'price_asc',
      productIds: [ids.cap],
    };
    const created = await createCollection(client, owner, storeId, input);
    expect(created.collection).toMatchObject({
      handle: 'linen',
      descriptionHtml: '<p>Breathable</p>',
      published: true,
    });
    // An automated collection keeps no picked products.
    expect(created.products).toEqual([]);
    expect(created.productCount).toBe(2);
    const again = await createCollection(client, owner, storeId, input);
    expect(again.collection.handle).toBe('linen-2');

    const listed = await listCollections(client, owner, storeId);
    expect(listed.map((item) => [item.collection.title, item.productCount])).toEqual([
      ['Linen', 2],
      ['Linen', 2],
    ]);

    const taken = await catchCatalogError(
      updateCollection(client, owner, storeId, again.collection.id, { ...input, handle: 'linen' }),
    );
    expect([taken.code, taken.field]).toEqual(['HANDLE_TAKEN', 'handle']);
    const saved = await updateCollection(client, owner, storeId, again.collection.id, {
      ...input,
      title: 'Summer linen',
      handle: 'Summer Linen',
      match: 'any',
      conditions: [
        ...(input.conditions ?? []),
        { field: 'vendor', operator: 'equals', value: 'nordic' },
      ],
    });
    expect(saved.collection).toMatchObject({ handle: 'summer-linen', match: 'any' });

    const changes: [Partial<CollectionInput>, string][] = [
      [{ conditions: [] }, 'conditions'],
      [{ sortOrder: 'manual' }, 'sortOrder'],
    ];
    for (const [change, field] of changes) {
      const refused = await catchCatalogError(
        createCollection(client, owner, storeId, { ...input, ...change }),
      );
      expect([refused.code, refused.field]).toEqual(['VALIDATION', field]);
    }
  });

  it('keeps a manual collection’s products in order, only from its own store', async () => {
    const { owner, storeId, ids } = await createStoreWithProducts();
    const manual = await createCollection(client, owner, storeId, {
      title: 'Homepage picks',
      kind: 'manual',
      sortOrder: 'manual',
      productIds: [ids.cap, ids.shirt],
    });
    expect(manual.products.map((item) => item.id)).toEqual([ids.cap, ids.shirt]);
    expect(manual.productCount).toBe(2);
    const reordered = await updateCollection(client, owner, storeId, manual.collection.id, {
      title: 'Homepage picks',
      kind: 'manual',
      sortOrder: 'title_desc',
      productIds: [ids.shirt, ids.trousers, ids.cap],
    });
    expect(reordered.products.map((item) => item.id)).toEqual([ids.cap, ids.trousers, ids.shirt]);

    const other = await createStoreWithProducts();
    const foreign = await catchCatalogError(
      updateCollection(client, owner, storeId, manual.collection.id, {
        title: 'Homepage picks',
        kind: 'manual',
        productIds: [ids.shirt, other.ids.cap],
      }),
    );
    expect([foreign.code, foreign.field]).toEqual(['VALIDATION', 'productIds.1']);
    const image = await catchCatalogError(
      updateCollection(client, owner, storeId, manual.collection.id, {
        title: 'Homepage picks',
        kind: 'manual',
        image: { mediaId: ids.cap },
      }),
    );
    expect([image.code, image.field]).toEqual(['VALIDATION', 'image.mediaId']);
    // The other store sees nothing of it.
    const hidden = await catchCatalogError(
      findStoreCollection(client, other.owner, other.storeId, manual.collection.id),
    );
    expect(hidden.code).toBe('NOT_FOUND');

    // A deleted product leaves the collection.
    await deleteProducts(client, owner, storeId, [ids.trousers]);
    const after = await findStoreCollection(client, owner, storeId, manual.collection.id);
    expect(after.products.map((item) => item.id)).toEqual([ids.cap, ids.shirt]);
  });

  it('hides, shows and deletes collections; products: view may only read', async () => {
    const { owner, storeId, accountId } = await createStoreWithProducts();
    const created = await createCollection(client, owner, storeId, {
      title: 'Ramadan gifts',
      kind: 'manual',
      publishAt: '2030-02-15T00:00:00.000Z',
    });
    expect(isCollectionVisible(created.collection, new Date('2026-12-11'))).toBe(false);
    expect(isCollectionVisible(created.collection, new Date('2030-03-01'))).toBe(true);
    expect(
      await setCollectionsPublished(client, owner, storeId, [created.collection.id], false),
    ).toBe(1);
    expect(
      await setCollectionsPublished(client, owner, storeId, [created.collection.id], false),
    ).toBe(0);

    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    expect(await listCollections(client, support, storeId)).toHaveLength(1);
    const refused = await catchCatalogError(
      deleteCollections(client, support, storeId, [created.collection.id]),
    );
    expect(refused.code).toBe('FORBIDDEN');
    expect(await deleteCollections(client, owner, storeId, [created.collection.id])).toEqual({
      deleted: 1,
      titles: ['Ramadan gifts'],
      releasedMediaIds: [],
    });
    expect(await listCollections(client, owner, storeId)).toEqual([]);
  });
});
