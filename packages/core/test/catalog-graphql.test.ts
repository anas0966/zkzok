// The catalog's GraphQL fields (docs/tasks/P2-04-products-screens.md): the editor's round
// trip, the list, errors with their field, permissions, image uploads and image links.
import { graphql, type ExecutionResult } from 'graphql';
import { describe, expect, it } from 'vitest';
import { createGraphqlSchema, type GraphqlContext } from '../src/graphql/index.ts';
import { createAccessEvaluator } from '../src/modules/permissions/index.ts';
import { fakeJobs } from './jobs-harness.ts';
import { createPng, imgproxy, storage, uploadWithForm } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const schema = createGraphqlSchema();

// Runs an operation as a person.
function runAs(
  userId: string,
  source: string,
  variableValues: Record<string, unknown> = {},
): Promise<ExecutionResult> {
  const context: GraphqlContext = {
    viewer: { userId, name: 'Rania Odeh', email: `${userId}@catalog.test`, locale: 'en' },
    access: createAccessEvaluator(client, userId),
    database: client,
    storefrontDomain: 'zkzok.com',
    mailer: { sendMail: () => Promise.resolve(), close: () => undefined },
    appUrl: 'http://localhost:4320',
    media: { storage, urls: imgproxy },
    jobs: fakeJobs,
    origin: { ip: '203.0.113.9' },
    consumeRateLimit: () => Promise.resolve({ allowed: true }),
  };
  return graphql({ schema, source, contextValue: context, variableValues });
}

// The data of a result that must have succeeded.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the shape it expects.
function readData<T>(result: ExecutionResult): T {
  expect(result.errors).toBeUndefined();
  return result.data as T;
}

const PRODUCT_FIELDS = `id title handle status descriptionHtml tags
  options { id name values }
  variants { id optionValues sku priceMinor compareAtPriceMinor weightGrams }
  media { id alt url(width: 256) }`;

const CREATE = `mutation ($storeId: ID!, $input: ProductInput!) {
  createProduct(storeId: $storeId, input: $input) { ${PRODUCT_FIELDS} } }`;
const UPDATE = `mutation ($storeId: ID!, $id: ID!, $input: ProductInput!) {
  updateProduct(storeId: $storeId, id: $id, input: $input) { ${PRODUCT_FIELDS} } }`;

interface ProductResult {
  id: string;
  handle: string;
  options: { id: string; name: string; values: string[] }[];
  variants: { id: string; sku: string | null; priceMinor: number }[];
  media: { id: string; alt: string; url: string }[];
}

const SHIRT = {
  title: 'Linen Shirt',
  descriptionHtml: '<p>Soft</p><img src=x onerror=alert(1)>',
  status: 'active',
  tags: ['linen'],
  options: [{ name: 'Size', values: ['M', 'L'] }],
  variants: [
    { optionValues: ['M'], sku: 'GQL-M', priceMinor: 2_500_000_000_000 / 1000, weightGrams: 350 },
    { optionValues: ['L'], sku: 'GQL-L', priceMinor: 25_000, compareAtPriceMinor: 30_000 },
  ],
};

describe('the product editor over GraphQL', () => {
  it('creates, reads and saves a product, with amounts beyond 32 bits', async () => {
    const { owner, storeId } = await createCatalogStore();
    const input = {
      ...SHIRT,
      variants: SHIRT.variants.map((v) => ({ ...v, sku: `${v.sku}-${storeId.slice(0, 6)}` })),
    };
    const { createProduct: created } = readData<{
      createProduct: ProductResult & { descriptionHtml: string };
    }>(await runAs(owner, CREATE, { storeId, input }));
    expect(created).toMatchObject({ handle: 'linen-shirt', descriptionHtml: '<p>Soft</p>' });
    expect(created.variants[0]?.priceMinor).toBe(2_500_000_000);

    const [m, l] = created.variants;
    const { updateProduct: saved } = readData<{ updateProduct: ProductResult }>(
      await runAs(owner, UPDATE, {
        storeId,
        id: created.id,
        input: {
          title: 'Linen Shirt',
          options: [{ id: created.options[0]?.id, name: 'Size', values: ['M', 'L', 'XL'] }],
          variants: [
            { id: m?.id, optionValues: ['M'], priceMinor: 26_000 },
            { id: l?.id, optionValues: ['L'], priceMinor: 26_000 },
            { optionValues: ['XL'], priceMinor: 27_000, sku: null },
          ],
        },
      }),
    );
    expect(saved.variants.map((v) => v.id).slice(0, 2)).toEqual([m?.id, l?.id]);
    expect(saved.variants).toHaveLength(3);

    const { product } = readData<{ product: ProductResult }>(
      await runAs(
        owner,
        `query ($storeId: ID!, $id: ID!) { product(storeId: $storeId, id: $id) { ${PRODUCT_FIELDS} } }`,
        {
          storeId,
          id: created.id,
        },
      ),
    );
    expect(product.options[0]?.values).toEqual(['M', 'L', 'XL']);
  });

  it('passes refusals to the admin with their code and field', async () => {
    const { owner, storeId } = await createCatalogStore();
    const sku = `DUP-${storeId.slice(0, 6)}`;
    const variants = [{ optionValues: [], sku, priceMinor: 1 }];
    readData(await runAs(owner, CREATE, { storeId, input: { title: 'A', variants } }));
    const taken = await runAs(owner, CREATE, { storeId, input: { title: 'B', variants } });
    expect(taken.errors?.[0]?.extensions).toMatchObject({
      code: 'SKU_TAKEN',
      field: 'variants.0.sku',
    });
    const invalid = await runAs(owner, CREATE, {
      storeId,
      input: { title: 'C', variants: [{ priceMinor: 5, compareAtPriceMinor: 4 }] },
    });
    expect(invalid.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: 'variants.0.compareAtPriceMinor',
    });
    const negative = await runAs(owner, CREATE, {
      storeId,
      input: { title: 'D', variants: [{ priceMinor: -1 }] },
    });
    expect(negative.errors?.[0]?.message).toMatch(/MinorAmount/u);
  });

  it('lets products: view read but not write, and hides the catalog from others', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const accountant = await addMemberWithRole(owner, accountId, storeId, 'accountant');
    const list = `query ($storeId: ID!) { products(storeId: $storeId) { total counts { all } } }`;
    expect(readData(await runAs(support, list, { storeId }))).toEqual({
      products: { total: 0, counts: { all: 0 } },
    });
    const write = await runAs(support, CREATE, {
      storeId,
      input: { title: 'X', variants: [{ priceMinor: 1 }] },
    });
    expect(write.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    expect((await runAs(accountant, list, { storeId })).errors?.[0]?.extensions['code']).toBe(
      'FORBIDDEN',
    );
    const stranger = await createCatalogStore();
    expect((await runAs(stranger.owner, list, { storeId })).errors?.[0]?.extensions['code']).toBe(
      'NOT_FOUND',
    );
  });
});

describe('translations and market prices over GraphQL', () => {
  const LOCALIZATION = `translations { locale title descriptionHtml seoTitle
      options { optionId name values { value translation } } mediaAlt { mediaId alt } }
    marketPrices { variantId market currency priceMinor compareAtPriceMinor }`;

  it('saves a translation with option values and image text, and fixed prices per market', async () => {
    const { owner, storeId } = await createCatalogStore();
    const { createProduct: created } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, {
        storeId,
        input: {
          title: 'قميص',
          options: SHIRT.options,
          variants: SHIRT.variants.map((v) => ({ ...v, sku: null })),
        },
      }),
    );
    const size = created.options[0]?.id;
    const png = createPng(12, 12);
    const { requestMediaUpload: upload } = readData<{
      requestMediaUpload: {
        media: { id: string };
        url: string;
        fields: { name: string; value: string }[];
      };
    }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!) { requestMediaUpload(storeId: $storeId,
          input: { fileName: "a.png", contentType: "image/png", byteSize: ${String(png.length)} }) {
          media { id } url fields { name value } } }`,
        { storeId },
      ),
    );
    await uploadWithForm(
      { url: upload.url, fields: Object.fromEntries(upload.fields.map((f) => [f.name, f.value])) },
      new Uint8Array(png),
      'image/png',
    );
    const imageId = upload.media.id;
    // The upload's expiry is scheduled with it (P2-09).
    expect(fakeJobs.started).toContainEqual(
      expect.objectContaining({
        workflow: 'removeExpiredUpload',
        workflowId: `media-expiry-${imageId}`,
      }),
    );
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!) { confirmMediaUpload(storeId: $storeId, mediaId: $id) { id } }`,
        { storeId, id: imageId },
      ),
    );
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!, $media: [ProductMediaInput!]!) {
          setProductMedia(storeId: $storeId, productId: $id, media: $media) { id } }`,
        { storeId, id: created.id, media: [{ mediaId: imageId, alt: 'أمامي' }] },
      ),
    );

    const SAVE = `mutation ($storeId: ID!, $id: ID!, $input: ProductTranslationInput!) {
      saveProductTranslation(storeId: $storeId, productId: $id, input: $input) { locale title } }`;
    readData(
      await runAs(owner, SAVE, {
        storeId,
        id: created.id,
        input: {
          locale: 'en',
          title: 'Shirt',
          descriptionHtml: '<p>Soft</p><script>x</script>',
          options: [
            {
              optionId: size,
              name: 'Size',
              values: [
                { value: 'M', translation: 'Medium' },
                { value: 'L', translation: ' ' },
              ],
            },
          ],
          mediaAlt: [{ mediaId: imageId, alt: 'Front' }],
        },
      }),
    );
    const [m, l] = created.variants;
    const PRICES = `mutation ($storeId: ID!, $id: ID!, $prices: [VariantMarketPriceInput!]!) {
      saveVariantMarketPrices(storeId: $storeId, productId: $id, prices: $prices) { market currency } }`;
    expect(
      readData(
        await runAs(owner, PRICES, {
          storeId,
          id: created.id,
          prices: [
            { variantId: m?.id, market: 'SA', priceMinor: 9_500, compareAtPriceMinor: 12_000 },
            { variantId: l?.id, market: 'SA', priceMinor: 9_900 },
          ],
        }),
      ),
    ).toEqual({
      saveVariantMarketPrices: [
        { market: 'SA', currency: 'SAR' },
        { market: 'SA', currency: 'SAR' },
      ],
    });

    const { product } = readData<{ product: unknown }>(
      await runAs(
        owner,
        `query ($storeId: ID!, $id: ID!) { product(storeId: $storeId, id: $id) { ${LOCALIZATION} } }`,
        { storeId, id: created.id },
      ),
    );
    expect(product).toEqual({
      translations: [
        {
          locale: 'en',
          title: 'Shirt',
          descriptionHtml: '<p>Soft</p>',
          seoTitle: null,
          options: [
            { optionId: size, name: 'Size', values: [{ value: 'M', translation: 'Medium' }] },
          ],
          mediaAlt: [{ mediaId: imageId, alt: 'Front' }],
        },
      ],
      marketPrices: expect.arrayContaining([
        {
          variantId: m?.id,
          market: 'SA',
          currency: 'SAR',
          priceMinor: 9_500,
          compareAtPriceMinor: 12_000,
        },
        {
          variantId: l?.id,
          market: 'SA',
          currency: 'SAR',
          priceMinor: 9_900,
          compareAtPriceMinor: null,
        },
      ]) as unknown,
    });

    const foreignImage = await runAs(owner, SAVE, {
      storeId,
      id: created.id,
      input: { locale: 'en', mediaAlt: [{ mediaId: created.id, alt: 'x' }] },
    });
    expect(foreignImage.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: `mediaAlt.${created.id}`,
    });
    const otherMarket = await runAs(owner, PRICES, {
      storeId,
      id: created.id,
      prices: [{ variantId: m?.id, market: 'AE', priceMinor: 1 }],
    });
    expect(otherMarket.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: '0.market',
    });
    expect(
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $id: ID!) { deleteProductTranslation(storeId: $storeId, productId: $id, locale: en) }`,
          { storeId, id: created.id },
        ),
      ),
    ).toEqual({ deleteProductTranslation: true });

    // Deleting the product hands its image to a cleanup job (P2-09).
    expect(
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $ids: [ID!]!) { deleteProducts(storeId: $storeId, ids: $ids) }`,
          { storeId, ids: [created.id] },
        ),
      ),
    ).toEqual({ deleteProducts: 1 });
    const cleanup = fakeJobs.started.find((entry) => entry.workflow === 'removeReleasedMedia');
    expect(cleanup?.input).toMatchObject({ mediaIds: [imageId] });
    const { backgroundJobs } = readData<{ backgroundJobs: { kind: string; status: string }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { backgroundJobs(storeId: $storeId) { kind status } }`,
        {
          storeId,
        },
      ),
    );
    expect(backgroundJobs).toEqual([{ kind: 'media_cleanup', status: 'queued' }]);
  });

  it('refuses translations and prices to products: view', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const { createProduct: created } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, { storeId, input: { title: 'A', variants: [{ priceMinor: 1 }] } }),
    );
    const write = await runAs(
      support,
      `mutation ($storeId: ID!, $id: ID!) { saveProductTranslation(storeId: $storeId, productId: $id, input: { locale: en, title: "A" }) { locale } }`,
      { storeId, id: created.id },
    );
    expect(write.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
  });
});

describe('the products list and images over GraphQL', () => {
  it('uploads an image, puts it on a product, and lists it as the cover with signed links', async () => {
    const { owner, storeId } = await createCatalogStore();
    const png = createPng(30, 20);
    const { requestMediaUpload: upload } = readData<{
      requestMediaUpload: {
        media: { id: string; ready: boolean };
        url: string;
        fields: { name: string; value: string }[];
      };
    }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $input: MediaUploadInput!) {
          requestMediaUpload(storeId: $storeId, input: $input) { media { id ready } url fields { name value } } }`,
        { storeId, input: { fileName: 'a.png', contentType: 'image/png', byteSize: png.length } },
      ),
    );
    expect(upload.media.ready).toBe(false);
    const sent = await uploadWithForm(
      { url: upload.url, fields: Object.fromEntries(upload.fields.map((f) => [f.name, f.value])) },
      new Uint8Array(png),
      'image/png',
    );
    expect(sent.status).toBe(204);
    const { confirmMediaUpload: image } = readData<{
      confirmMediaUpload: { id: string; width: number; ready: boolean };
    }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!) { confirmMediaUpload(storeId: $storeId, mediaId: $id) { id width ready } }`,
        { storeId, id: upload.media.id },
      ),
    );
    expect(image).toMatchObject({ width: 30, ready: true });

    const { createProduct: product } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, {
        storeId,
        input: { title: 'Cap', variants: [{ priceMinor: 900, sku: null }] },
      }),
    );
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!, $media: [ProductMediaInput!]!) {
          setProductMedia(storeId: $storeId, productId: $id, media: $media) { id } }`,
        { storeId, id: product.id, media: [{ mediaId: image.id, alt: 'Front' }] },
      ),
    );
    const { products } = readData<{
      products: {
        items: { id: string; cover: { alt: string; url: string } | null; minPriceMinor: number }[];
        currency: string;
        variantTotal: number;
      };
    }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { products(storeId: $storeId, query: { status: all, search: "cap" }) {
          items { id minPriceMinor cover { alt url(width: 128, format: avif) } } currency variantTotal } }`,
        { storeId },
      ),
    );
    expect(products).toMatchObject({ currency: 'JOD', variantTotal: 1 });
    expect(products.items[0]).toMatchObject({
      id: product.id,
      minPriceMinor: 900,
      cover: { alt: 'Front' },
    });
    const served = await fetch(products.items[0]?.cover?.url ?? '');
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/avif');

    const badWidth = await runAs(
      owner,
      `query ($storeId: ID!, $id: ID!) { product(storeId: $storeId, id: $id) { media { url(width: 333) } } }`,
      { storeId, id: product.id },
    );
    expect(badWidth.errors?.[0]?.extensions).toMatchObject({ code: 'VALIDATION', field: 'width' });

    expect(
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $id: ID!) { deleteMedia(storeId: $storeId, mediaId: $id) }`,
          {
            storeId,
            id: image.id,
          },
        ),
      ),
    ).toEqual({ deleteMedia: true });
  });
});

describe('collections over GraphQL (P2-06)', () => {
  it('previews, creates, lists, saves and deletes a collection; view may only read', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    readData(
      await runAs(owner, CREATE, {
        storeId,
        input: { title: 'Linen Shirt', tags: ['linen'], variants: [{ priceMinor: 25_000 }] },
      }),
    );
    const rules = {
      match: 'all',
      conditions: [{ field: 'tag', operator: 'equals', value: 'LINEN' }],
    };
    expect(
      readData(
        await runAs(
          owner,
          `query ($storeId: ID!, $rules: CollectionRulesInput!) {
            collectionPreview(storeId: $storeId, rules: $rules) { total items { title minPriceMinor } } }`,
          { storeId, rules },
        ),
      ),
    ).toEqual({
      collectionPreview: { total: 1, items: [{ title: 'Linen Shirt', minPriceMinor: 25_000 }] },
    });

    const FIELDS =
      'id handle kind productCount conditions { field operator value } products { title }';
    const { createCollection: created } = readData<{
      createCollection: { id: string; handle: string; productCount: number };
    }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $input: CollectionInput!) {
          createCollection(storeId: $storeId, input: $input) { ${FIELDS} } }`,
        { storeId, input: { title: 'Linen', kind: 'automated', ...rules } },
      ),
    );
    expect(created).toMatchObject({ handle: 'linen', productCount: 1 });
    const { collections } = readData<{ collections: { id: string; productCount: number }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { collections(storeId: $storeId) { id productCount } }`,
        {
          storeId,
        },
      ),
    );
    expect(collections).toEqual([{ id: created.id, productCount: 1 }]);

    const invalid = await runAs(
      owner,
      `mutation ($storeId: ID!, $id: ID!, $input: CollectionInput!) {
        updateCollection(storeId: $storeId, id: $id, input: $input) { id } }`,
      {
        storeId,
        id: created.id,
        input: {
          title: 'Linen',
          kind: 'automated',
          conditions: [{ field: 'price', operator: 'equals', value: 'abc' }],
        },
      },
    );
    expect(invalid.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: 'conditions.0.value',
    });

    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const write = await runAs(
      support,
      `mutation ($storeId: ID!, $ids: [ID!]!) { deleteCollections(storeId: $storeId, ids: $ids) }`,
      { storeId, ids: [created.id] },
    );
    expect(write.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    expect(
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $ids: [ID!]!) { deleteCollections(storeId: $storeId, ids: $ids) }`,
          { storeId, ids: [created.id] },
        ),
      ),
    ).toEqual({ deleteCollections: 1 });
  });
});

describe('inventory over GraphQL (P2-07)', () => {
  it('adds a warehouse, links it, adjusts stock, transfers it and reads the history', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const { createProduct: product } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, {
        storeId,
        input: { title: 'Cap', variants: [{ priceMinor: 9_000 }] },
      }),
    );
    const variantId = product.variants[0]?.id;
    const LOCATION = `mutation ($accountId: ID!, $input: LocationInput!) {
      createLocation(accountId: $accountId, input: $input) { id name capacityPercent } }`;
    const { createLocation: warehouse } = readData<{ createLocation: { id: string } }>(
      await runAs(owner, LOCATION, {
        accountId,
        input: { name: 'Amman Central', kind: 'warehouse', country: 'JO', capacityUnits: 100 },
      }),
    );
    const { createLocation: shop } = readData<{ createLocation: { id: string } }>(
      await runAs(owner, LOCATION, {
        accountId,
        input: { name: 'Abdoun', kind: 'retail', country: 'JO' },
      }),
    );
    for (const id of [warehouse.id, shop.id]) {
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $id: ID!) { linkStoreLocation(storeId: $storeId, locationId: $id) { priority } }`,
          { storeId, id },
        ),
      );
    }
    expect(
      readData(
        await runAs(
          owner,
          `mutation ($storeId: ID!, $input: InventoryAdjustmentInput!) {
            adjustInventory(storeId: $storeId, input: $input) { onHand available } }`,
          {
            storeId,
            input: { locationId: warehouse.id, variantId, delta: 40, reason: 'received' },
          },
        ),
      ),
    ).toEqual({ adjustInventory: { onHand: 40, available: 40 } });
    const route = {
      fromLocationId: warehouse.id,
      toLocationId: shop.id,
      fromStoreId: storeId,
      toStoreId: storeId,
    };
    expect(
      readData(
        await runAs(
          owner,
          `query ($accountId: ID!, $route: TransferRouteInput!) {
            transferStock(accountId: $accountId, route: $route) { atSource atDestination variant { productTitle } } }`,
          { accountId, route },
        ),
      ),
    ).toEqual({
      transferStock: [{ atSource: 40, atDestination: 0, variant: { productTitle: 'Cap' } }],
    });
    const { createTransfer: transfer } = readData<{
      createTransfer: { id: string; status: string };
    }>(
      await runAs(
        owner,
        `mutation ($accountId: ID!, $input: InventoryTransferInput!) {
          createTransfer(accountId: $accountId, input: $input, send: true) { id status number units } }`,
        { accountId, input: { ...route, reason: 'restock', lines: [{ variantId, quantity: 10 }] } },
      ),
    );
    expect(transfer).toMatchObject({ status: 'in_transit', number: 1001, units: 10 });
    const { locations } = readData<{
      locations: {
        name: string;
        onHand: number;
        incoming: number;
        capacityPercent: number | null;
      }[];
    }>(
      await runAs(
        owner,
        `query ($accountId: ID!) { locations(accountId: $accountId) { name onHand incoming capacityPercent } }`,
        { accountId },
      ),
    );
    expect(locations).toEqual([
      { name: 'Abdoun', onHand: 0, incoming: 10, capacityPercent: null },
      { name: 'Amman Central', onHand: 30, incoming: 0, capacityPercent: 30 },
    ]);
    const { inventoryMovements } = readData<{
      inventoryMovements: { delta: number; reason: string }[];
    }>(
      await runAs(
        owner,
        `query ($storeId: ID!) { inventoryMovements(storeId: $storeId) { delta reason } }`,
        { storeId },
      ),
    );
    expect(inventoryMovements).toEqual([
      { delta: -10, reason: 'transfer_out' },
      { delta: 40, reason: 'received' },
    ]);
    // Screen 16: the store's cards and rows at the warehouse.
    expect(
      readData(
        await runAs(
          owner,
          `query ($storeId: ID!, $filter: StoreStockFilterInput!) {
            storeStockLocations(storeId: $storeId) { onHand location { name } }
            storeStock(storeId: $storeId, filter: $filter) {
              total rows { available status variant { productTitle lowStockThreshold } } } }`,
          { storeId, filter: { locationId: warehouse.id, lowOnly: false } },
        ),
      ),
    ).toEqual({
      storeStockLocations: [
        { onHand: 30, location: { name: 'Amman Central' } },
        { onHand: 0, location: { name: 'Abdoun' } },
      ],
      storeStock: {
        total: 1,
        rows: [
          { available: 30, status: 'in', variant: { productTitle: 'Cap', lowStockThreshold: 5 } },
        ],
      },
    });
  });
});

describe('the audit log of products and stock (P2-11)', () => {
  const ACTIVITY = `query ($accountId: ID!) { activityLog(accountId: $accountId, first: 50) {
    events { action category storeIds actorName details } } }`;

  interface LoggedEvent {
    action: string;
    category: string;
    storeIds: string[];
    actorName: string;
    details: string;
  }

  // The account's log as a person sees it, newest first, with parsed details.
  async function readLog(
    userId: string,
    accountId: string,
  ): Promise<(Omit<LoggedEvent, 'details'> & { details: Record<string, unknown> })[]> {
    const { activityLog } = readData<{ activityLog: { events: LoggedEvent[] } }>(
      await runAs(userId, ACTIVITY, { accountId }),
    );
    return activityLog.events.map((event) => ({
      ...event,
      details: JSON.parse(event.details) as Record<string, unknown>,
    }));
  }

  it('records price and status changes and deletions, but not other edits or refusals', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const { createProduct: shirt } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, { storeId, input: SHIRT }),
    );
    const sameInput = {
      ...SHIRT,
      variants: shirt.variants.map((variant, index) => ({
        ...SHIRT.variants[index],
        id: variant.id,
      })),
    };
    readData(
      await runAs(owner, UPDATE, {
        storeId,
        id: shirt.id,
        input: { ...sameInput, title: 'Linen Shirt II' },
      }),
    );
    expect(await readLog(owner, accountId)).toEqual([]);

    const repriced = {
      ...sameInput,
      variants: sameInput.variants.map((variant, index) =>
        index === 1 ? { ...variant, priceMinor: 27_000 } : variant,
      ),
    };
    readData(await runAs(owner, UPDATE, { storeId, id: shirt.id, input: repriced }));
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $ids: [ID!]!) { setProductsStatus(storeId: $storeId, ids: $ids, status: archived) }`,
        { storeId, ids: [shirt.id] },
      ),
    );
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    const DELETE = `mutation ($storeId: ID!, $ids: [ID!]!) { deleteProducts(storeId: $storeId, ids: $ids) }`;
    const refused = await runAs(support, DELETE, { storeId, ids: [shirt.id] });
    expect(refused.errors?.[0]?.extensions['code']).toBe('FORBIDDEN');
    readData(await runAs(owner, DELETE, { storeId, ids: [shirt.id] }));

    const log = await readLog(owner, accountId);
    expect(log.map((event) => event.action)).toEqual([
      'product.deleted',
      'product.statusChanged',
      'product.pricesChanged',
    ]);
    expect(log.every((event) => event.category === 'product')).toBe(true);
    expect(log.every((event) => event.storeIds.join() === storeId)).toBe(true);
    expect(log[0]?.details).toMatchObject({ count: 1, names: ['Linen Shirt'] });
    expect(log[1]?.details).toMatchObject({ status: 'archived', count: 1 });
    expect(log[2]?.details).toMatchObject({ productTitle: 'Linen Shirt', count: 1 });
  });

  it('records stock moves for the stores they concern, and hides them from other stores', async () => {
    const { owner, storeId, accountId } = await createCatalogStore();
    const other = await createCatalogStore(owner, accountId);
    const { createProduct: cap } = readData<{ createProduct: ProductResult }>(
      await runAs(owner, CREATE, {
        storeId,
        input: { title: 'Cap', variants: [{ priceMinor: 9_000 }] },
      }),
    );
    const { createLocation: warehouse } = readData<{ createLocation: { id: string } }>(
      await runAs(
        owner,
        `mutation ($accountId: ID!, $input: LocationInput!) { createLocation(accountId: $accountId, input: $input) { id } }`,
        { accountId, input: { name: 'Amman Central', kind: 'warehouse', country: 'JO' } },
      ),
    );
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!) { linkStoreLocation(storeId: $storeId, locationId: $id) { priority } }`,
        { storeId, id: warehouse.id },
      ),
    );
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $input: InventoryAdjustmentInput!) { adjustInventory(storeId: $storeId, input: $input) { onHand } }`,
        {
          storeId,
          input: {
            locationId: warehouse.id,
            variantId: cap.variants[0]?.id,
            delta: 12,
            reason: 'received',
          },
        },
      ),
    );
    const log = await readLog(owner, accountId);
    expect(log.map((event) => [event.action, event.storeIds])).toEqual([
      ['inventory.adjusted', [storeId]],
      ['inventory.locationLinked', [storeId]],
      ['inventory.locationCreated', []],
    ]);
    expect(log[0]?.details).toMatchObject({ delta: 12, reason: 'received', onHand: 12 });
    expect(log[1]?.details).toMatchObject({ locationName: 'Amman Central' });

    // A manager of the other store sees none of it (the warehouse's creation is account-wide).
    const manager = await addMemberWithRole(owner, accountId, other.storeId, 'manager');
    expect(await readLog(manager, accountId)).toEqual([]);
  });
});
