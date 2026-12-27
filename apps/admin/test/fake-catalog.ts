// A store's catalog in memory for the admin's jsdom tests (P2-04): products with options,
// variants and images, the list with its tabs, search and filters, uploads, and refusals.
import { vi } from 'vitest';

/** A product as the fake API keeps it (the editor's fields). */
export interface FakeProduct {
  id: string;
  title: string;
  descriptionHtml: string;
  handle: string;
  status: 'active' | 'draft' | 'archived';
  publishAt: string | null;
  productType: string | null;
  vendor: string | null;
  tags: string[];
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: string;
  updatedAt: string;
  options: { id: string; name: string; values: string[] }[];
  variants: Record<string, unknown>[];
  media: Record<string, unknown>[];
  translations: Record<string, unknown>[];
  marketPrices: Record<string, unknown>[];
}

/** A collection as the fake API keeps it (P2-06). */
export type FakeCollection = Record<string, unknown> & {
  id: string;
  title: string;
  kind: 'manual' | 'automated';
  productIds: string[];
};

/** The fake catalog: products, collections, the person's products access, and a refusal. */
export const fakeCatalog: {
  products: FakeProduct[];
  collections: FakeCollection[];
  level: 'edit' | 'view';
  /** Whether the role may export the catalog and its stock. */
  canExport: boolean;
  refuseSave: { code: string; field?: string } | null;
} = { products: [], collections: [], level: 'edit', canExport: false, refuseSave: null };

let nextId = 0;

/**
 * Makes an id for the fake catalog.
 *
 * @param prefix - What it names.
 * @returns A new id.
 */
function createFakeId(prefix: string): string {
  nextId += 1;
  return `${prefix}-${String(nextId)}`;
}

/**
 * An image as the API sends it.
 *
 * @param id - Its id.
 * @param alt - Its alternative text.
 * @returns The image.
 */
export function createFakeImage(id: string, alt = ''): Record<string, unknown> {
  return {
    id,
    alt,
    fileName: `${id}.png`,
    width: 40,
    height: 30,
    ready: true,
    preview: `http://images.test/${id}-512.webp`,
    thumbnail: `http://images.test/${id}-128.webp`,
    url: `http://images.test/${id}-128.webp`,
  };
}

/**
 * A product with defaults for the fields a test does not care about.
 *
 * @param fields - The fields to set.
 * @returns The product.
 */
export function createFakeProduct(fields: Partial<FakeProduct> & { title: string }): FakeProduct {
  const id = fields.id ?? createFakeId('product');
  return {
    id,
    descriptionHtml: '',
    handle: fields.title.toLowerCase().replace(/\s+/gu, '-'),
    status: 'draft',
    publishAt: null,
    productType: null,
    vendor: null,
    tags: [],
    seoTitle: null,
    seoDescription: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    options: [],
    variants: [
      {
        id: createFakeId('variant'),
        optionValues: [],
        sku: null,
        barcode: null,
        priceMinor: 25_000,
        compareAtPriceMinor: null,
        costMinor: null,
        taxable: true,
        trackQuantity: true,
        continueSellingWhenOutOfStock: false,
        lowStockThreshold: 5,
        requiresShipping: true,
        weightGrams: null,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        hsCode: null,
        originCountry: null,
      },
    ],
    media: [],
    translations: [],
    marketPrices: [],
    ...fields,
  };
}

/**
 * Changes one product of the fake catalog.
 *
 * @param id - The product.
 * @param change - The fields to change, from the product as it is.
 */
function updateProduct(id: string, change: (product: FakeProduct) => Partial<FakeProduct>): void {
  fakeCatalog.products = fakeCatalog.products.map((product) =>
    product.id === id ? { ...product, ...change(product) } : product,
  );
}

/**
 * A product as the list shows it.
 *
 * @param product - The product.
 * @returns The list row.
 */
function convertToListItem(product: FakeProduct): Record<string, unknown> {
  const prices = product.variants.map((variant) => Number(variant['priceMinor']));
  return {
    id: product.id,
    title: product.title,
    status: product.status,
    publishAt: product.publishAt,
    productType: product.productType,
    vendor: product.vendor,
    variantCount: product.variants.length,
    minPriceMinor: Math.min(...prices),
    maxPriceMinor: Math.max(...prices),
    sku: product.variants[0]?.['sku'] ?? null,
    cover: product.media[0] ?? null,
  };
}

/**
 * Applies the editor's input to a product, as the API would (ids for new rows).
 *
 * @param product - The product (new or saved).
 * @param input - The editor's input.
 * @returns The saved product.
 */
function applyProductInput(product: FakeProduct, input: Record<string, unknown>): FakeProduct {
  const options = (
    (input['options'] ?? []) as { id?: string; name: string; values: string[] }[]
  ).map((option) => ({ ...option, id: option.id ?? createFakeId('option') }));
  const variants = (input['variants'] as Record<string, unknown>[]).map((variant) => ({
    ...variant,
    id: (variant['id'] as string | null | undefined) ?? createFakeId('variant'),
  }));
  const handle = typeof input['handle'] === 'string' ? input['handle'] : product.handle;
  return {
    ...product,
    ...(input as Partial<FakeProduct>),
    handle,
    options,
    variants,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * A GraphQL answer with data, as the fake API sends it.
 *
 * @param result - The response's data.
 * @returns The response.
 */
export function buildGraphqlReply(result: unknown): Response {
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  return new Response(JSON.stringify({ data: result }));
}

/**
 * A GraphQL refusal with its code and the field refused, as the fake API sends it.
 *
 * @param code - The error code.
 * @param field - The field refused, if any.
 * @returns The response.
 */
export function buildGraphqlRefusal(code: string, field?: string): Response {
  return new Response(
    JSON.stringify({ errors: [{ extensions: { code, ...(field ? { field } : {}) } }] }),
  );
}

/**
 * Answers the catalog's GraphQL operations, or `null` for other operations.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @param store - The store the screens open.
 * @returns The response, or `null`.
 */
export function answerCatalogGraphql(
  query: string,
  variables: Record<string, unknown>,
  store: Record<string, unknown> | undefined,
): Response | null {
  const reply = buildGraphqlReply;
  const refuse = buildGraphqlRefusal;
  const find = () => fakeCatalog.products.find((product) => product.id === variables['id']);
  if (query.includes('query ProductStore')) {
    return reply({
      store: store
        ? {
            ...store,
            permissions: ['products', 'settings', 'orders', 'refunds', 'customers', 'payouts'].map(
              (area) => ({
                area,
                level: fakeCatalog.level,
                export: area === 'products' && fakeCatalog.canExport,
              }),
            ),
          }
        : null,
    });
  }
  if (query.includes('query ProductList')) {
    const listQuery = (variables['query'] ?? {}) as Record<
      string,
      string | number | null | undefined
    >;
    const search = String(listQuery['search'] ?? '').toLowerCase();
    const matching = fakeCatalog.products.filter(
      (product) =>
        (!search || product.title.toLowerCase().includes(search)) &&
        (!listQuery['vendor'] || product.vendor === listQuery['vendor']) &&
        (!listQuery['productType'] || product.productType === listQuery['productType']),
    );
    const tab = String(listQuery['status'] ?? 'all');
    const inTab = matching.filter((product) => tab === 'all' || product.status === tab);
    const pageSize = Number(listQuery['pageSize'] ?? 25);
    const page = Number(listQuery['page'] ?? 1);
    const count = (status: string) =>
      matching.filter((product) => product.status === status).length;
    return reply({
      products: {
        total: inTab.length,
        page,
        pageSize,
        currency: 'JOD',
        variantTotal: fakeCatalog.products.reduce(
          (sum, product) => sum + product.variants.length,
          0,
        ),
        counts: {
          all: matching.length,
          active: count('active'),
          draft: count('draft'),
          archived: count('archived'),
        },
        items: inTab.slice((page - 1) * pageSize, page * pageSize).map(convertToListItem),
      },
    });
  }
  if (query.includes('query CatalogFacets')) {
    const values = (pick: (product: FakeProduct) => (string | null)[]) => [
      ...new Set(
        fakeCatalog.products.flatMap(pick).filter((value): value is string => Boolean(value)),
      ),
    ];
    return reply({
      catalogFacets: {
        productTypes: values((product) => [product.productType]),
        vendors: values((product) => [product.vendor]),
        tags: values((product) => product.tags),
      },
    });
  }
  if (query.includes('query Product(')) {
    const product = find();
    return product ? reply({ product }) : refuse('NOT_FOUND');
  }
  if (query.includes('mutation CreateProduct') || query.includes('mutation UpdateProduct')) {
    if (fakeCatalog.refuseSave)
      return refuse(fakeCatalog.refuseSave.code, fakeCatalog.refuseSave.field);
    const input = variables['input'] as Record<string, unknown>;
    const creating = query.includes('CreateProduct');
    const before = creating ? createFakeProduct({ title: String(input['title']) }) : find();
    if (!before) return refuse('NOT_FOUND');
    const saved = applyProductInput(before, input);
    fakeCatalog.products = creating
      ? [...fakeCatalog.products, saved]
      : fakeCatalog.products.map((product) => (product.id === saved.id ? saved : product));
    return reply({ [creating ? 'createProduct' : 'updateProduct']: saved });
  }
  if (query.includes('mutation SetProductsStatus')) {
    const ids = variables['ids'] as string[];
    fakeCatalog.products = fakeCatalog.products.map((product) =>
      ids.includes(product.id)
        ? { ...product, status: variables['status'] as FakeProduct['status'] }
        : product,
    );
    return reply({ setProductsStatus: ids.length });
  }
  if (query.includes('mutation DeleteProducts')) {
    const ids = variables['ids'] as string[];
    fakeCatalog.products = fakeCatalog.products.filter((product) => !ids.includes(product.id));
    return reply({ deleteProducts: ids.length });
  }
  if (query.includes('mutation SetProductMedia')) {
    const media = (variables['media'] as { mediaId: string; alt: string }[]).map((item) =>
      createFakeImage(item.mediaId, item.alt),
    );
    fakeCatalog.products = fakeCatalog.products.map((product) =>
      product.id === variables['productId'] ? { ...product, media } : product,
    );
    return reply({ setProductMedia: media });
  }
  if (query.includes('mutation SaveProductTranslation')) {
    const input = variables['input'] as Record<string, unknown>;
    const saved = {
      title: null,
      descriptionHtml: null,
      seoTitle: null,
      seoDescription: null,
      options: [],
      mediaAlt: [],
      ...input,
    };
    updateProduct(String(variables['productId']), (product) => ({
      translations: [
        ...product.translations.filter((item) => item['locale'] !== input['locale']),
        saved,
      ],
    }));
    return reply({ saveProductTranslation: saved });
  }
  if (query.includes('mutation DeleteProductTranslation')) {
    updateProduct(String(variables['productId']), (product) => ({
      translations: product.translations.filter((item) => item['locale'] !== variables['locale']),
    }));
    return reply({ deleteProductTranslation: true });
  }
  if (query.includes('mutation SaveVariantMarketPrices')) {
    const currencies: Record<string, string> = { SA: 'SAR', KW: 'KWD', AE: 'AED' };
    const prices = (variables['prices'] as Record<string, unknown>[]).map((price) => ({
      compareAtPriceMinor: null,
      ...price,
      currency: currencies[String(price['market'])] ?? 'USD',
    }));
    updateProduct(String(variables['productId']), () => ({ marketPrices: prices }));
    return reply({ saveVariantMarketPrices: prices });
  }
  const collectionReply = answerCollectionGraphql(query, variables);
  if (collectionReply !== undefined) return reply(collectionReply);
  if (query.includes('mutation RequestMediaUpload')) {
    const input = variables['input'] as { fileName: string };
    if (input.fileName.startsWith('refused')) return refuse('VALIDATION', 'contentType');
    return reply({
      requestMediaUpload: {
        media: { id: createFakeId('media') },
        url: 'http://storage.test/upload',
        fields: [{ name: 'key', value: 'stores/s/media/m' }],
      },
    });
  }
  if (query.includes('mutation ConfirmMediaUpload')) {
    return reply({ confirmMediaUpload: createFakeImage(String(variables['id'])) });
  }
  return null;
}

/**
 * The products a fake collection holds: picked ones, or those with a tag its first condition
 * names (the fake understands only `tag equals`, which the tests use).
 *
 * @param collection - The collection or the rules.
 * @returns The products as collections show them.
 */
function listFakeCollectionProducts(
  collection: Record<string, unknown>,
): Record<string, unknown>[] {
  const conditions = (collection['conditions'] ?? []) as { field: string; value: string }[];
  const chosen =
    collection['kind'] === 'manual'
      ? ((collection['productIds'] ?? []) as string[]).flatMap((id) =>
          fakeCatalog.products.filter((product) => product.id === id),
        )
      : fakeCatalog.products.filter((product) =>
          conditions.some(
            (condition) =>
              condition.field === 'tag' &&
              product.tags.some((tag) => tag.toLowerCase() === condition.value.toLowerCase()),
          ),
        );
  return chosen.map((product) => ({
    id: product.id,
    title: product.title,
    status: product.status,
    minPriceMinor: Math.min(...product.variants.map((variant) => Number(variant['priceMinor']))),
    cover: product.media[0] ?? null,
  }));
}

/**
 * A fake collection as the API sends it, with its count and products.
 *
 * @param collection - The stored collection.
 * @returns The response object.
 */
function convertFakeCollection(collection: FakeCollection): Record<string, unknown> {
  const products = listFakeCollectionProducts(collection);
  return {
    descriptionHtml: '',
    match: 'all',
    conditions: [],
    sortOrder: collection.kind === 'manual' ? 'manual' : 'created_desc',
    published: true,
    publishAt: null,
    seoTitle: null,
    seoDescription: null,
    image: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    handle: collection.title.toLowerCase().replace(/\s+/gu, '-'),
    ...collection,
    productCount: products.length,
    products: collection.kind === 'manual' ? products : [],
  };
}

/**
 * Answers the collection operations (P2-06) against the fake catalog.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response data, or `undefined` for another operation.
 */
function answerCollectionGraphql(query: string, variables: Record<string, unknown>): unknown {
  if (query.includes('query CollectionList')) {
    return { collections: fakeCatalog.collections.map(convertFakeCollection) };
  }
  if (query.includes('query Collection(')) {
    const found = fakeCatalog.collections.find((collection) => collection.id === variables['id']);
    return { collection: found ? convertFakeCollection(found) : null };
  }
  if (query.includes('query CollectionPreview')) {
    const items = listFakeCollectionProducts({
      kind: 'automated',
      ...(variables['rules'] as object),
    });
    return {
      collectionPreview: { total: items.length, items: items.slice(0, Number(variables['first'])) },
    };
  }
  if (query.includes('mutation CreateCollection') || query.includes('mutation UpdateCollection')) {
    const input = variables['input'] as Record<string, unknown>;
    const creating = query.includes('CreateCollection');
    const saved: FakeCollection = {
      ...input,
      image: null,
      id: creating ? createFakeId('collection') : String(variables['id']),
      title: String(input['title']),
      kind: input['kind'] === 'manual' ? 'manual' : 'automated',
      productIds: (input['productIds'] ?? []) as string[],
    };
    fakeCatalog.collections = creating
      ? [...fakeCatalog.collections, saved]
      : fakeCatalog.collections.map((collection) =>
          collection.id === saved.id ? saved : collection,
        );
    return { [creating ? 'createCollection' : 'updateCollection']: convertFakeCollection(saved) };
  }
  if (query.includes('mutation DeleteCollections')) {
    const ids = variables['ids'] as string[];
    fakeCatalog.collections = fakeCatalog.collections.filter((item) => !ids.includes(item.id));
    return { deleteCollections: ids.length };
  }
  if (query.includes('mutation SetCollectionsPublished')) {
    const ids = variables['ids'] as string[];
    fakeCatalog.collections = fakeCatalog.collections.map((item) =>
      ids.includes(item.id) ? { ...item, published: variables['published'] } : item,
    );
    return { setCollectionsPublished: ids.length };
  }
  return undefined;
}

/**
 * Replaces XMLHttpRequest for uploads: reports progress, then answers with `status`.
 *
 * @param status - The storage's answer.
 */
export function stubUploads(status = 204): void {
  vi.stubGlobal(
    'XMLHttpRequest',
    class {
      status = 0;
      readonly upload = new EventTarget();
      private readonly events = new EventTarget();

      open(): void {
        // The method and URL do not matter to the fake.
      }

      addEventListener(type: string, listener: EventListener): void {
        this.events.addEventListener(type, listener);
      }

      send(): void {
        queueMicrotask(() => {
          this.upload.dispatchEvent(
            Object.assign(new Event('progress'), { lengthComputable: true, loaded: 5, total: 10 }),
          );
          this.status = status;
          this.events.dispatchEvent(new Event('load'));
        });
      }
    },
  );
}
