// The catalog against the real test database (docs/tasks/P2-02): products with options and
// variants, saves that keep variant ids, SKUs and handles, the list, statuses, translations,
// market prices, archived stores, permissions and store isolation.
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { assertTenantIsolation } from '@zkzok/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import {
  CatalogError,
  createProduct,
  deleteProductTranslation,
  deleteProducts,
  findProduct,
  listCatalogFacets,
  listProducts,
  productVariants,
  products,
  saveProductTranslation,
  saveVariantMarketPrices,
  setProductsStatus,
  updateProduct,
  type ProductInput,
} from '../src/modules/catalog/index.ts';
import { assignStoreRole, findTemplateRoleId } from '../src/modules/permissions/index.ts';
import {
  archiveStore,
  chooseStorePlan,
  createStore,
  updateStoreMarkets,
} from '../src/modules/stores/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'catalog-test' });

afterAll(async () => {
  await closeDatabaseClient(client);
});

// A store with markets set: Arabic by default plus English, JOD, Jordan plus Saudi Arabia.
async function createCatalogStore(owner = randomUUID(), accountId?: string) {
  const store = await createStore(
    client,
    owner,
    {
      name: 'Urban Threads',
      subdomain: `cat-${randomUUID().slice(0, 8)}`,
      industry: 'fashion',
      country: 'JO',
      sellingStage: 'starting',
    },
    accountId,
  );
  await updateStoreMarkets(client, owner, store.id, {
    languages: ['ar', 'en'],
    defaultLanguage: 'ar',
    currencies: ['JOD'],
    defaultCurrency: 'JOD',
    primaryMarket: 'JO',
    otherMarkets: ['SA'],
  });
  await chooseStorePlan(client, owner, store.id, { plan: 'pro', billingInterval: 'monthly' });
  return { owner, storeId: store.id, accountId: store.accountId };
}

// Adds a member with a template role in a store.
async function addMemberWithRole(
  owner: string,
  accountId: string,
  storeId: string,
  template: 'manager' | 'accountant' | 'support',
): Promise<string> {
  const member = randomUUID();
  await runInTenantContext(client, { accountId }, (tx) =>
    tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
  );
  const roleId = await findTemplateRoleId(client, owner, accountId, template);
  await assignStoreRole(client, owner, { storeId, memberUserId: member, roleId });
  return member;
}

// The item at an index, failing the test when it is missing.
function readItem<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${String(index)}`);
  return item;
}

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

// A shirt in two colours and two sizes.
const shirt = (sku = randomUUID().slice(0, 8)): ProductInput => ({
  title: 'Linen Shirt',
  descriptionHtml: '<p>Soft <strong>linen</strong></p><script>alert(1)</script>',
  status: 'active',
  productType: 'Shirts',
  vendor: 'Atelier',
  tags: ['summer', 'linen', 'summer'],
  options: [
    { name: 'Color', values: ['Blue', 'White'] },
    { name: 'Size', values: ['M', 'L'] },
  ],
  variants: [
    { optionValues: ['Blue', 'M'], sku: `${sku}-BM`, priceMinor: 25_000 },
    { optionValues: ['Blue', 'L'], sku: `${sku}-BL`, priceMinor: 25_000 },
    {
      optionValues: ['White', 'M'],
      sku: `${sku}-WM`,
      priceMinor: 27_500,
      compareAtPriceMinor: 30_000,
    },
    { optionValues: ['White', 'L'], priceMinor: 27_500 },
  ],
});

describe('products with options and variants', () => {
  it('creates a product: sanitized description, unique tags, handle from the title', async () => {
    const { owner, storeId } = await createCatalogStore();
    const created = await createProduct(client, owner, storeId, shirt());
    expect(created.product).toMatchObject({
      title: 'Linen Shirt',
      handle: 'linen-shirt',
      status: 'active',
      descriptionHtml: '<p>Soft <strong>linen</strong></p>',
      tags: ['summer', 'linen'],
      createdBy: owner,
    });
    expect(created.options.map((option) => [option.position, option.name])).toEqual([
      [0, 'Color'],
      [1, 'Size'],
    ]);
    expect(created.variants.map((variant) => variant.optionValues)).toEqual([
      ['Blue', 'M'],
      ['Blue', 'L'],
      ['White', 'M'],
      ['White', 'L'],
    ]);
    expect(created.variants[2]).toMatchObject({ priceMinor: 27_500, compareAtPriceMinor: 30_000 });

    const second = await createProduct(client, owner, storeId, {
      ...shirt(),
      title: 'Linen  Shirt!',
    });
    expect(second.product.handle).toBe('linen-shirt-2');
    const arabic = await createProduct(client, owner, storeId, {
      title: 'قميص كتّان',
      variants: [{ priceMinor: 1000 }],
    });
    expect(arabic.product.handle).toBe('قميص-كتان');
    expect(arabic.options).toEqual([]);
    expect(arabic.variants).toHaveLength(1);
  });

  it('saves again keeping variant ids, adding and removing what changed', async () => {
    const { owner, storeId } = await createCatalogStore();
    const sku = randomUUID().slice(0, 8);
    const created = await createProduct(client, owner, storeId, shirt(sku));
    const [blueM, blueL, whiteM] = created.variants;
    const [color, size] = created.options;
    const saved = await updateProduct(client, owner, storeId, created.product.id, {
      title: 'Linen Shirt v2',
      options: [
        { id: size?.id, name: 'Size', values: ['M', 'L', 'XL'] },
        { id: color?.id, name: 'Color', values: ['Blue', 'White'] },
      ],
      variants: [
        // Swapping two SKUs in one save is allowed (deferred constraint).
        { id: blueM?.id, optionValues: ['M', 'Blue'], sku: `${sku}-BL`, priceMinor: 26_000 },
        { id: blueL?.id, optionValues: ['L', 'Blue'], sku: `${sku}-BM`, priceMinor: 26_000 },
        { id: whiteM?.id, optionValues: ['M', 'White'], priceMinor: 27_500 },
        { optionValues: ['XL', 'Blue'], sku: `${sku}-BXL`, priceMinor: 28_000 },
      ],
    });
    expect(saved.product.title).toBe('Linen Shirt v2');
    expect(saved.product.handle).toBe(created.product.handle);
    expect(saved.options.map((option) => [option.id, option.name])).toEqual([
      [size?.id, 'Size'],
      [color?.id, 'Color'],
    ]);
    expect(saved.variants.map((variant) => variant.id).slice(0, 3)).toEqual([
      blueM?.id,
      blueL?.id,
      whiteM?.id,
    ]);
    expect(saved.variants.map((variant) => variant.sku)).toEqual([
      `${sku}-BL`,
      `${sku}-BM`,
      null,
      `${sku}-BXL`,
    ]);
    expect(saved.variants).toHaveLength(4);
    expect(saved.product.updatedAt.getTime()).toBeGreaterThanOrEqual(
      created.product.updatedAt.getTime(),
    );
  });

  it('refuses invalid products, naming the field', async () => {
    const { owner, storeId } = await createCatalogStore();
    const cases: [ProductInput, string][] = [
      [{ ...shirt(), title: ' ' }, 'title'],
      [{ ...shirt(), variants: [] }, 'variants'],
      [{ title: 'x', variants: [{ priceMinor: -1 }] }, 'variants.0.priceMinor'],
      [{ title: 'x', variants: [{ priceMinor: 1.5 }] }, 'variants.0.priceMinor'],
      [
        { title: 'x', variants: [{ priceMinor: 100, compareAtPriceMinor: 90 }] },
        'variants.0.compareAtPriceMinor',
      ],
      [
        { title: 'x', variants: [{ priceMinor: 1, optionValues: ['Blue'] }] },
        'variants.0.optionValues',
      ],
      [
        {
          ...shirt(),
          variants: [
            readItem(shirt().variants, 0),
            { ...readItem(shirt().variants, 0), sku: null },
          ],
        },
        'variants.1.optionValues',
      ],
      [
        {
          title: 'x',
          options: [
            { name: 'Color', values: ['A'] },
            { name: 'color', values: ['B'] },
          ],
          variants: [{ priceMinor: 1, optionValues: ['A', 'B'] }],
        },
        'options.1.name',
      ],
      [
        {
          title: 'x',
          options: [1, 2, 3, 4].map((n) => ({ name: `O${String(n)}`, values: ['a'] })),
          variants: [{ priceMinor: 1, optionValues: ['a', 'a', 'a', 'a'] }],
        },
        'options',
      ],
    ];
    for (const [input, field] of cases) {
      const error = await catchCatalogError(createProduct(client, owner, storeId, input));
      expect([error.code, error.field], field).toEqual(['VALIDATION', field]);
    }
  });

  it('keeps SKUs unique in the store and refuses a taken handle', async () => {
    const { owner, storeId } = await createCatalogStore();
    const sku = randomUUID().slice(0, 8);
    const first = await createProduct(client, owner, storeId, shirt(sku));
    const again = await catchCatalogError(createProduct(client, owner, storeId, shirt(sku)));
    expect([again.code, again.field]).toEqual(['SKU_TAKEN', 'variants.0.sku']);
    const twice = await catchCatalogError(
      createProduct(client, owner, storeId, {
        title: 'Twice',
        options: [{ name: 'Size', values: ['S', 'M'] }],
        variants: [
          { optionValues: ['S'], sku: 'DUP', priceMinor: 1 },
          { optionValues: ['M'], sku: 'DUP', priceMinor: 1 },
        ],
      }),
    );
    expect([twice.code, twice.field]).toEqual(['SKU_TAKEN', 'variants.1.sku']);
    const other = await createProduct(client, owner, storeId, {
      title: 'Hat',
      variants: [{ priceMinor: 1 }],
    });
    const handle = await catchCatalogError(
      updateProduct(client, owner, storeId, other.product.id, {
        title: 'Hat',
        handle: first.product.handle,
        variants: [{ id: other.variants[0]?.id, priceMinor: 1 }],
      }),
    );
    expect([handle.code, handle.field]).toEqual(['HANDLE_TAKEN', 'handle']);
    // The same SKU in another store is fine.
    const elsewhere = await createCatalogStore();
    await expect(
      createProduct(client, elsewhere.owner, elsewhere.storeId, shirt(sku)),
    ).resolves.toBeTruthy();
  });

  it('refuses another product’s variant or option ids', async () => {
    const { owner, storeId } = await createCatalogStore();
    const a = await createProduct(client, owner, storeId, shirt());
    const b = await createProduct(client, owner, storeId, {
      title: 'Hat',
      variants: [{ priceMinor: 1 }],
    });
    const variant = await catchCatalogError(
      updateProduct(client, owner, storeId, b.product.id, {
        title: 'Hat',
        variants: [{ id: a.variants[0]?.id, priceMinor: 1 }],
      }),
    );
    expect([variant.code, variant.field]).toEqual(['VALIDATION', 'variants.0.id']);
    const option = await catchCatalogError(
      updateProduct(client, owner, storeId, b.product.id, {
        title: 'Hat',
        options: [{ id: a.options[0]?.id, name: 'Color', values: ['Blue'] }],
        variants: [{ optionValues: ['Blue'], priceMinor: 1 }],
      }),
    );
    expect([option.code, option.field]).toEqual(['VALIDATION', 'options.0.id']);
    const missing = await catchCatalogError(findProduct(client, owner, storeId, randomUUID()));
    expect(missing.code).toBe('NOT_FOUND');
  });
});

describe('the products list (screen 15)', () => {
  it('lists by tab, search and filters, with counts and price ranges', async () => {
    const { owner, storeId } = await createCatalogStore();
    const sku = randomUUID().slice(0, 8);
    const linen = await createProduct(client, owner, storeId, shirt(sku));
    await createProduct(client, owner, storeId, {
      title: 'Wool Scarf',
      status: 'draft',
      vendor: 'Nordic',
      productType: 'Scarves',
      tags: ['winter'],
      variants: [{ priceMinor: 9_000, sku: `${sku}-SCARF` }],
    });
    await createProduct(client, owner, storeId, {
      title: 'Old Cap',
      status: 'archived',
      variants: [{ priceMinor: 1_000 }],
    });

    const all = await listProducts(client, owner, storeId);
    expect(all.counts).toEqual({ all: 3, draft: 1, active: 1, archived: 1 });
    expect(all.total).toBe(3);
    expect(all.currency).toBe('JOD');
    expect(all.items.map((item) => item.title)).toEqual(['Old Cap', 'Wool Scarf', 'Linen Shirt']);
    expect(all.items[2]).toMatchObject({
      id: linen.product.id,
      variantCount: 4,
      minPriceMinor: 25_000,
      maxPriceMinor: 27_500,
      sku: `${sku}-BM`,
    });

    const drafts = await listProducts(client, owner, storeId, { status: 'draft' });
    expect(drafts.items.map((item) => item.title)).toEqual(['Wool Scarf']);
    expect(drafts.total).toBe(1);
    expect((await listProducts(client, owner, storeId, { search: 'scarf' })).items).toHaveLength(1);
    expect((await listProducts(client, owner, storeId, { search: `${sku}-wm` })).items[0]?.id).toBe(
      linen.product.id,
    );
    expect((await listProducts(client, owner, storeId, { search: '100%' })).total).toBe(0);
    expect((await listProducts(client, owner, storeId, { vendor: 'Nordic' })).total).toBe(1);
    expect((await listProducts(client, owner, storeId, { productType: 'Shirts' })).total).toBe(1);
    expect((await listProducts(client, owner, storeId, { tag: 'linen' })).total).toBe(1);
    const paged = await listProducts(client, owner, storeId, { pageSize: 2, page: 2 });
    expect(paged.items.map((item) => item.title)).toEqual(['Linen Shirt']);

    expect(await listCatalogFacets(client, owner, storeId)).toEqual({
      productTypes: ['Scarves', 'Shirts'],
      vendors: ['Atelier', 'Nordic'],
      tags: ['linen', 'summer', 'winter'],
    });
  });

  it('changes statuses and deletes products, ignoring other stores’ ids', async () => {
    const { owner, storeId } = await createCatalogStore();
    const a = await createProduct(client, owner, storeId, {
      title: 'A',
      variants: [{ priceMinor: 1 }],
    });
    const b = await createProduct(client, owner, storeId, {
      title: 'B',
      variants: [{ priceMinor: 1 }],
    });
    const other = await createCatalogStore();
    const theirs = await createProduct(client, other.owner, other.storeId, {
      title: 'Theirs',
      variants: [{ priceMinor: 1 }],
    });
    const ids = [a.product.id, b.product.id, theirs.product.id];
    expect(await setProductsStatus(client, owner, storeId, ids, 'active')).toBe(2);
    expect(await setProductsStatus(client, owner, storeId, ids, 'active')).toBe(0);
    expect(await deleteProducts(client, owner, storeId, [a.product.id, theirs.product.id])).toBe(1);
    expect((await listProducts(client, owner, storeId)).items.map((item) => item.title)).toEqual([
      'B',
    ]);
    expect(
      (await findProduct(client, other.owner, other.storeId, theirs.product.id)).product.status,
    ).toBe('draft');
    const bad = await catchCatalogError(
      setProductsStatus(client, owner, storeId, ['nope'], 'active'),
    );
    expect([bad.code, bad.field]).toEqual(['VALIDATION', '0']);
  });
});

describe('translations and market prices', () => {
  it('saves a translation in another store language, with option names and values', async () => {
    const { owner, storeId } = await createCatalogStore();
    const created = await createProduct(client, owner, storeId, shirt());
    const color = readItem(created.options, 0);
    const saved = await saveProductTranslation(client, owner, storeId, created.product.id, {
      locale: 'en',
      title: 'Linen Shirt',
      descriptionHtml: '<p onclick="x()">Soft</p>',
      options: { [color.id]: { name: 'Colour', values: { Blue: 'Navy' } } },
    });
    expect(saved).toMatchObject({
      locale: 'en',
      descriptionHtml: '<p>Soft</p>',
      options: { [color.id]: { name: 'Colour', values: { Blue: 'Navy' } } },
    });
    const replaced = await saveProductTranslation(client, owner, storeId, created.product.id, {
      locale: 'en',
      title: 'Linen shirt',
    });
    expect(replaced).toMatchObject({ title: 'Linen shirt', descriptionHtml: null, options: {} });
    expect(
      (await findProduct(client, owner, storeId, created.product.id)).translations,
    ).toHaveLength(1);

    const defaultLanguage = await catchCatalogError(
      saveProductTranslation(client, owner, storeId, created.product.id, {
        locale: 'ar',
        title: 'x',
      }),
    );
    expect([defaultLanguage.code, defaultLanguage.field]).toEqual(['VALIDATION', 'locale']);
    const unknownValue = await catchCatalogError(
      saveProductTranslation(client, owner, storeId, created.product.id, {
        locale: 'en',
        options: { [color.id]: { values: { Purple: 'Violet' } } },
      }),
    );
    expect([unknownValue.code, unknownValue.field]).toEqual(['VALIDATION', `options.${color.id}`]);

    expect(await deleteProductTranslation(client, owner, storeId, created.product.id, 'en')).toBe(
      true,
    );
    expect(await deleteProductTranslation(client, owner, storeId, created.product.id, 'en')).toBe(
      false,
    );
  });

  it('replaces fixed market prices in the market’s currency, only for the store’s markets', async () => {
    const { owner, storeId } = await createCatalogStore();
    const created = await createProduct(client, owner, storeId, shirt());
    const first = readItem(created.variants, 0);
    const second = readItem(created.variants, 1);
    const saved = await saveVariantMarketPrices(client, owner, storeId, created.product.id, [
      { variantId: first.id, market: 'SA', priceMinor: 135_00, compareAtPriceMinor: 150_00 },
      { variantId: second.id, market: 'JO', priceMinor: 24_000 },
    ]);
    expect(saved.map((price) => [price.market, price.currency])).toEqual([
      ['SA', 'SAR'],
      ['JO', 'JOD'],
    ]);
    const outside = await catchCatalogError(
      saveVariantMarketPrices(client, owner, storeId, created.product.id, [
        { variantId: first.id, market: 'AE', priceMinor: 1 },
      ]),
    );
    expect([outside.code, outside.field]).toEqual(['VALIDATION', '0.market']);
    const other = await createProduct(client, owner, storeId, {
      title: 'Hat',
      variants: [{ priceMinor: 1 }],
    });
    const foreign = await catchCatalogError(
      saveVariantMarketPrices(client, owner, storeId, created.product.id, [
        { variantId: readItem(other.variants, 0).id, market: 'SA', priceMinor: 1 },
      ]),
    );
    expect([foreign.code, foreign.field]).toEqual(['VALIDATION', '0.variantId']);
    expect(await saveVariantMarketPrices(client, owner, storeId, created.product.id, [])).toEqual(
      [],
    );
    expect((await findProduct(client, owner, storeId, created.product.id)).marketPrices).toEqual(
      [],
    );
  });
});

describe('who may read and write the catalog', () => {
  it('lets view read but not write, hides it without access, and freezes archived stores', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const created = await createProduct(client, owner, storeId, shirt());
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const accountant = await addMemberWithRole(owner, accountId, storeId, 'accountant');
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');

    expect((await findProduct(client, support, storeId, created.product.id)).product.id).toBe(
      created.product.id,
    );
    expect((await catchCatalogError(createProduct(client, support, storeId, shirt()))).code).toBe(
      'FORBIDDEN',
    );
    expect((await catchCatalogError(listProducts(client, accountant, storeId))).code).toBe(
      'FORBIDDEN',
    );
    await expect(createProduct(client, manager, storeId, shirt())).resolves.toBeTruthy();
    expect((await catchCatalogError(listProducts(client, randomUUID(), storeId))).code).toBe(
      'NOT_FOUND',
    );
    expect((await catchCatalogError(listProducts(client, owner, 'not-a-uuid'))).code).toBe(
      'NOT_FOUND',
    );

    await archiveStore(client, owner, storeId);
    expect((await catchCatalogError(createProduct(client, owner, storeId, shirt()))).code).toBe(
      'ARCHIVED',
    );
    expect((await listProducts(client, owner, storeId)).total).toBe(2);
  });

  it('keeps each store’s catalog to itself, even within one account', async () => {
    const first = await createCatalogStore();
    const second = await createCatalogStore(first.owner, first.accountId);
    expect(second.accountId).toBe(first.accountId);
    const created = await createProduct(client, first.owner, first.storeId, shirt());
    expect((await listProducts(client, first.owner, second.storeId)).total).toBe(0);
    expect(
      (
        await catchCatalogError(
          findProduct(client, first.owner, second.storeId, created.product.id),
        )
      ).code,
    ).toBe('NOT_FOUND');
    const inFirst = { userId: first.owner, accountId: first.accountId, storeId: first.storeId };
    const inSecond = { ...inFirst, storeId: second.storeId };
    let next = 0;
    await assertTenantIsolation(
      client,
      { a: inFirst, b: inSecond },
      {
        insertRow: async (tx, tenant) => {
          next += 1;
          await tx.insert(products).values({
            storeId: tenant.storeId ?? '',
            title: `Probe ${String(next)}`,
            handle: `probe-${randomUUID()}`,
          });
        },
        countRows: async (tx) => (await tx.select({ id: products.id }).from(products)).length,
        updateRows: async (tx) =>
          (await tx.update(products).set({ title: 'Changed' }).returning({ id: products.id }))
            .length,
        deleteRows: async (tx) => (await tx.delete(products).returning({ id: products.id })).length,
      },
    );
    // A variant cannot be attached to another store's product, even by a direct write.
    await expect(
      runInTenantContext(client, inSecond, (tx) =>
        tx.insert(productVariants).values({
          storeId: second.storeId,
          productId: created.product.id,
          position: 0,
          priceMinor: 1,
        }),
      ),
    ).rejects.toThrow();
  });
});
