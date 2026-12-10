// The catalog's GraphQL fields (docs/tasks/P2-04-products-screens.md): the editor's round
// trip, the list, errors with their field, permissions, image uploads and image links.
import { graphql, type ExecutionResult } from 'graphql';
import { describe, expect, it } from 'vitest';
import { createGraphqlSchema, type GraphqlContext } from '../src/graphql/index.ts';
import { createAccessEvaluator } from '../src/modules/permissions/index.ts';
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
