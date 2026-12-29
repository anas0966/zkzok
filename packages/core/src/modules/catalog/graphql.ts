/**
 * The catalog's part of the admin GraphQL API (P2-04, screens 15, 18, 217, 218): products
 * with their options, variants and images, the products list, and the image uploads the
 * editor needs (the media module's services, registered here so media stays free of the
 * builder). Reading needs `products: view`, changing `products: edit`; the services check
 * again themselves.
 * @module catalog
 */
import { GraphQLError } from 'graphql';
import {
  UploadFieldType,
  builder,
  listUploadFields,
  removeNullFields,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import {
  MEDIA_FORMATS,
  MEDIA_WIDTHS,
  confirmMediaUpload,
  deleteMedia,
  requestMediaUpload,
  type MediaAsset,
  type MediaWidth,
} from '../media/index.ts';
import { runStoreAudited } from '../stores/index.ts';
import type { ProductDetails, ProductOption, ProductVariant } from './access.ts';
import { scheduleMediaExpiry } from '../jobs/index.ts';
import { registerCollectionGraphql } from './collections-graphql.ts';
import { runCatalogDeletion } from './deletion-graphql.ts';
import { registerProductLocalizationGraphql } from './localization-graphql.ts';
import { setProductMedia } from './media.ts';
import { PRODUCT_STATUSES, listChangedPriceVariants } from './rules.ts';
import {
  createProduct,
  deleteProducts,
  findProduct,
  listCatalogFacets,
  listProducts,
  setProductsStatus,
  updateProduct,
  type CatalogFacets,
  type ProductListItem,
  type ProductListPage,
} from './service.ts';

const ProductStatusEnum = builder.enumType('ProductStatus', { values: PRODUCT_STATUSES });
const ProductTabEnum = builder.enumType('ProductTab', {
  values: [...PRODUCT_STATUSES, 'all'] as const,
});
const ImageFormatEnum = builder.enumType('ImageFormat', { values: MEDIA_FORMATS });

/** A stored image, with links at chosen widths (the online store's theme images too). */
export const MediaImageType = builder
  .objectRef<MediaAsset & { position?: number }>('MediaImage')
  .implement({
    description: 'An uploaded image of the store.',
    fields: (t) => ({
      id: t.exposeID('id'),
      alt: t.exposeString('alt'),
      fileName: t.exposeString('fileName'),
      contentType: t.exposeString('contentType'),
      byteSize: t.exposeInt('byteSize'),
      width: t.int({ nullable: true, resolve: (image) => image.width }),
      height: t.int({ nullable: true, resolve: (image) => image.height }),
      ready: t.boolean({ resolve: (image) => image.status === 'ready' }),
      url: t.string({
        description: `A signed link at one of the offered widths (${MEDIA_WIDTHS.join(', ')}).`,
        args: {
          width: t.arg.int({ required: true }),
          format: t.arg({ type: ImageFormatEnum, defaultValue: 'webp' }),
        },
        resolve: (image, { width, format }, context) => {
          if (!MEDIA_WIDTHS.includes(width as MediaWidth)) {
            throw new GraphQLError('This width is not offered.', {
              extensions: { code: 'VALIDATION', field: 'width' },
            });
          }
          return context.media.urls.buildImageUrl(image.storageKey, {
            width: width as MediaWidth,
            format: format ?? 'webp',
          });
        },
      }),
    }),
  });

const ProductOptionType = builder.objectRef<ProductOption>('ProductOption').implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    values: t.exposeStringList('values'),
  }),
});

const ProductVariantType = builder.objectRef<ProductVariant>('ProductVariant').implement({
  description: 'A sellable version of a product; amounts in the store’s minor unit.',
  fields: (t) => ({
    id: t.exposeID('id'),
    optionValues: t.exposeStringList('optionValues'),
    sku: t.exposeString('sku', { nullable: true }),
    barcode: t.exposeString('barcode', { nullable: true }),
    priceMinor: t.field({ type: 'MinorAmount', resolve: (variant) => variant.priceMinor }),
    compareAtPriceMinor: t.field({
      type: 'MinorAmount',
      nullable: true,
      resolve: (variant) => variant.compareAtPriceMinor,
    }),
    costMinor: t.field({
      type: 'MinorAmount',
      nullable: true,
      resolve: (variant) => variant.costMinor,
    }),
    taxable: t.exposeBoolean('taxable'),
    trackQuantity: t.exposeBoolean('trackQuantity'),
    continueSellingWhenOutOfStock: t.exposeBoolean('continueSellingWhenOutOfStock'),
    lowStockThreshold: t.exposeInt('lowStockThreshold'),
    requiresShipping: t.exposeBoolean('requiresShipping'),
    weightGrams: t.exposeInt('weightGrams', { nullable: true }),
    lengthMm: t.exposeInt('lengthMm', { nullable: true }),
    widthMm: t.exposeInt('widthMm', { nullable: true }),
    heightMm: t.exposeInt('heightMm', { nullable: true }),
    hsCode: t.exposeString('hsCode', { nullable: true }),
    originCountry: t.exposeString('originCountry', { nullable: true }),
  }),
});

const ProductType = builder.objectRef<ProductDetails>('Product').implement({
  description: 'A product with its options, variants and images (screen 18).',
  fields: (t) => ({
    id: t.id({ resolve: ({ product }) => product.id }),
    title: t.string({ resolve: ({ product }) => product.title }),
    descriptionHtml: t.string({
      description: 'Sanitized HTML (ADR-0016).',
      resolve: ({ product }) => product.descriptionHtml,
    }),
    handle: t.string({ resolve: ({ product }) => product.handle }),
    status: t.field({ type: ProductStatusEnum, resolve: ({ product }) => product.status }),
    publishAt: t.field({
      type: 'DateTime',
      nullable: true,
      resolve: ({ product }) => product.publishAt,
    }),
    productType: t.string({ nullable: true, resolve: ({ product }) => product.productType }),
    vendor: t.string({ nullable: true, resolve: ({ product }) => product.vendor }),
    tags: t.stringList({ resolve: ({ product }) => product.tags }),
    seoTitle: t.string({ nullable: true, resolve: ({ product }) => product.seoTitle }),
    seoDescription: t.string({ nullable: true, resolve: ({ product }) => product.seoDescription }),
    createdAt: t.field({ type: 'DateTime', resolve: ({ product }) => product.createdAt }),
    updatedAt: t.field({ type: 'DateTime', resolve: ({ product }) => product.updatedAt }),
    options: t.field({ type: [ProductOptionType], resolve: ({ options }) => options }),
    variants: t.field({ type: [ProductVariantType], resolve: ({ variants }) => variants }),
    media: t.field({ type: [MediaImageType], resolve: ({ media }) => media }),
  }),
});

const ProductListItemType = builder.objectRef<ProductListItem>('ProductListItem').implement({
  description: 'A row of the products list (screen 15).',
  fields: (t) => ({
    id: t.exposeID('id'),
    title: t.exposeString('title'),
    handle: t.exposeString('handle'),
    status: t.field({ type: ProductStatusEnum, resolve: (item) => item.status }),
    publishAt: t.field({ type: 'DateTime', nullable: true, resolve: (item) => item.publishAt }),
    productType: t.exposeString('productType', { nullable: true }),
    vendor: t.exposeString('vendor', { nullable: true }),
    tags: t.exposeStringList('tags'),
    variantCount: t.exposeInt('variantCount'),
    minPriceMinor: t.field({ type: 'MinorAmount', resolve: (item) => item.minPriceMinor }),
    maxPriceMinor: t.field({ type: 'MinorAmount', resolve: (item) => item.maxPriceMinor }),
    sku: t.exposeString('sku', { nullable: true }),
    updatedAt: t.field({ type: 'DateTime', resolve: (item) => item.updatedAt }),
    cover: t.field({ type: MediaImageType, nullable: true, resolve: (item) => item.cover }),
  }),
});

const ProductTabCountsType = builder
  .objectRef<ProductListPage['counts']>('ProductTabCounts')
  .implement({
    fields: (t) => ({
      all: t.exposeInt('all'),
      active: t.exposeInt('active'),
      draft: t.exposeInt('draft'),
      archived: t.exposeInt('archived'),
    }),
  });

const ProductListPageType = builder.objectRef<ProductListPage>('ProductListPage').implement({
  fields: (t) => ({
    items: t.field({ type: [ProductListItemType], resolve: (page) => page.items }),
    total: t.exposeInt('total', { description: 'Products matching the query, all pages.' }),
    counts: t.field({ type: ProductTabCountsType, resolve: (page) => page.counts }),
    page: t.exposeInt('page'),
    pageSize: t.exposeInt('pageSize'),
    currency: t.exposeString('currency', { nullable: true }),
    variantTotal: t.exposeInt('variantTotal'),
  }),
});

const CatalogFacetsType = builder.objectRef<CatalogFacets>('CatalogFacets').implement({
  fields: (t) => ({
    productTypes: t.exposeStringList('productTypes'),
    vendors: t.exposeStringList('vendors'),
    tags: t.exposeStringList('tags'),
  }),
});

const ProductListQueryInput = builder.inputType('ProductListQuery', {
  fields: (t) => ({
    status: t.field({ type: ProductTabEnum }),
    search: t.string(),
    productType: t.string(),
    vendor: t.string(),
    tag: t.string(),
    page: t.int(),
    pageSize: t.int(),
  }),
});

const ProductOptionInput = builder.inputType('ProductOptionInput', {
  fields: (t) => ({
    id: t.id(),
    name: t.string({ required: true }),
    values: t.stringList({ required: true }),
  }),
});

const ProductVariantInput = builder.inputType('ProductVariantInput', {
  fields: (t) => ({
    id: t.id(),
    optionValues: t.stringList(),
    sku: t.string(),
    barcode: t.string(),
    priceMinor: t.field({ type: 'MinorAmount', required: true }),
    compareAtPriceMinor: t.field({ type: 'MinorAmount' }),
    costMinor: t.field({ type: 'MinorAmount' }),
    taxable: t.boolean(),
    trackQuantity: t.boolean(),
    continueSellingWhenOutOfStock: t.boolean(),
    lowStockThreshold: t.int(),
    requiresShipping: t.boolean(),
    weightGrams: t.int(),
    lengthMm: t.int(),
    widthMm: t.int(),
    heightMm: t.int(),
    hsCode: t.string(),
    originCountry: t.string(),
  }),
});

const ProductInputType = builder.inputType('ProductInput', {
  description: 'A product as the editor saves it: fields, options and variants together.',
  fields: (t) => ({
    title: t.string({ required: true }),
    descriptionHtml: t.string(),
    handle: t.string(),
    status: t.field({ type: ProductStatusEnum }),
    publishAt: t.field({ type: 'DateTime' }),
    productType: t.string(),
    vendor: t.string(),
    tags: t.stringList(),
    seoTitle: t.string(),
    seoDescription: t.string(),
    options: t.field({ type: [ProductOptionInput] }),
    variants: t.field({ type: [ProductVariantInput], required: true }),
  }),
});

const ProductMediaInput = builder.inputType('ProductMediaInput', {
  fields: (t) => ({
    mediaId: t.id({ required: true }),
    alt: t.string(),
  }),
});

const MediaUploadInput = builder.inputType('MediaUploadInput', {
  fields: (t) => ({
    fileName: t.string({ required: true }),
    contentType: t.string({ required: true }),
    byteSize: t.int({ required: true }),
  }),
});

const MediaUploadType = builder
  .objectRef<Awaited<ReturnType<typeof requestMediaUpload>>>('MediaUpload')
  .implement({
    description: 'A signed form: POST its fields, then the file as `file`, to `url`.',
    fields: (t) => ({
      media: t.field({ type: MediaImageType, resolve: (upload) => upload.media }),
      url: t.string({ resolve: (upload) => upload.form.url }),
      fields: t.field({
        type: [UploadFieldType],
        resolve: (upload) => listUploadFields(upload.form),
      }),
    }),
  });

/**
 * Registers the catalog's (and the editor's media) types and fields on the shared builder.
 *
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see createGraphqlSchema - where it is called.
 */
export function registerCatalogGraphql(): void {
  registerProductLocalizationGraphql(ProductType);
  registerCollectionGraphql({ mediaImage: MediaImageType, productStatus: ProductStatusEnum });
  builder.queryFields((t) => ({
    products: t.field({
      type: ProductListPageType,
      description: 'Screen 15: a page of the store’s products, by tab, search and filters.',
      authScopes: (_root, { storeId }) => ({
        storeAccess: { id: storeId, area: 'products', access: 'view' },
      }),
      args: {
        storeId: t.arg.id({ required: true }),
        query: t.arg({ type: ProductListQueryInput }),
      },
      resolve: (_root, { storeId, query }, context) => {
        const signedIn = requireViewer(context);
        return listProducts(
          signedIn.database,
          signedIn.viewer.userId,
          storeId,
          query ? removeNullFields(query) : {},
          context.productSearch,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    product: t.field({
      type: ProductType,
      description: 'Screen 18: one product, everything the editor shows.',
      authScopes: (_root, { storeId }) => ({
        storeAccess: { id: storeId, area: 'products', access: 'view' },
      }),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return findProduct(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
    catalogFacets: t.field({
      type: CatalogFacetsType,
      description: 'Types, vendors and tags in use: the list filters and the editor’s suggestions.',
      authScopes: (_root, { storeId }) => ({
        storeAccess: { id: storeId, area: 'products', access: 'view' },
      }),
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) => {
        const signedIn = requireViewer(context);
        return listCatalogFacets(signedIn.database, signedIn.viewer.userId, storeId).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));

  builder.mutationFields((t) => {
    const readEditScope = (_root: unknown, { storeId }: { storeId: string | number }) => ({
      storeAccess: { id: String(storeId), area: 'products' as const, access: 'edit' as const },
    });
    return {
      createProduct: t.field({
        type: ProductType,
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          input: t.arg({ type: ProductInputType, required: true }),
        },
        resolve: (_root, { storeId, input }, context) => {
          const signedIn = requireViewer(context);
          return createProduct(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            convertProductInput(input),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      updateProduct: t.field({
        type: ProductType,
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          id: t.arg.id({ required: true }),
          input: t.arg({ type: ProductInputType, required: true }),
        },
        resolve: async (_root, { storeId, id, input }, context) => {
          // A price change is recorded (P2-11); other edits are not.
          const { after } = await runStoreAudited(
            context,
            storeId,
            async (client, userId) => ({
              before: await findProduct(client, userId, storeId, id),
              after: await updateProduct(client, userId, storeId, id, convertProductInput(input)),
            }),
            ({ before, after }) => {
              const changed = listChangedPriceVariants(before.variants, after.variants);
              return changed.length === 0
                ? null
                : {
                    action: 'product.pricesChanged',
                    details: { productTitle: after.product.title, count: changed.length },
                  };
            },
          );
          return after;
        },
      }),
      setProductsStatus: t.int({
        description: 'Activates, archives or drafts products; returns how many changed.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          ids: t.arg.idList({ required: true }),
          status: t.arg({ type: ProductStatusEnum, required: true }),
        },
        resolve: (_root, { storeId, ids, status }, context) =>
          runStoreAudited(
            context,
            storeId,
            (client, userId) => setProductsStatus(client, userId, storeId, ids.map(String), status),
            (changed) =>
              changed === 0
                ? null
                : { action: 'product.statusChanged', details: { status, count: changed } },
          ),
      }),
      deleteProducts: t.int({
        description: 'Deletes products; returns how many were deleted.',
        authScopes: readEditScope,
        args: { storeId: t.arg.id({ required: true }), ids: t.arg.idList({ required: true }) },
        resolve: (_root, { storeId, ids }, context) =>
          runCatalogDeletion(context, storeId, ids, 'product.deleted', deleteProducts),
      }),
      setProductMedia: t.field({
        type: [MediaImageType],
        description: 'Sets a product’s images in order, with their alternative text.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          productId: t.arg.id({ required: true }),
          media: t.arg({ type: [ProductMediaInput], required: true }),
        },
        resolve: (_root, { storeId, productId, media }, context) => {
          const signedIn = requireViewer(context);
          return setProductMedia(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            productId,
            media.map((item) => ({ mediaId: item.mediaId, alt: item.alt ?? '' })),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      requestMediaUpload: t.field({
        type: MediaUploadType,
        description: 'Starts an image upload: a signed form valid for 10 minutes.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          input: t.arg({ type: MediaUploadInput, required: true }),
        },
        resolve: async (_root, { storeId, input }, context) => {
          const signedIn = requireViewer(context);
          const upload = await requestMediaUpload(
            signedIn.database,
            context.media.storage,
            signedIn.viewer.userId,
            storeId,
            input as Parameters<typeof requestMediaUpload>[4],
          ).catch(rethrowAsGraphqlError);
          // Best effort: a pending upload left behind is deleted after a day (P2-09).
          await scheduleMediaExpiry(
            signedIn.database,
            context.jobs,
            signedIn.viewer.userId,
            storeId,
            upload.media.id,
          );
          return upload;
        },
      }),
      confirmMediaUpload: t.field({
        type: MediaImageType,
        description: 'Checks an uploaded file (its real type and size) and makes it usable.',
        authScopes: readEditScope,
        args: { storeId: t.arg.id({ required: true }), mediaId: t.arg.id({ required: true }) },
        resolve: (_root, { storeId, mediaId }, context) => {
          const signedIn = requireViewer(context);
          return confirmMediaUpload(
            signedIn.database,
            context.media.storage,
            signedIn.viewer.userId,
            storeId,
            mediaId,
          ).catch(rethrowAsGraphqlError);
        },
      }),
      deleteMedia: t.boolean({
        description: 'Deletes an image and takes it off every product.',
        authScopes: readEditScope,
        args: { storeId: t.arg.id({ required: true }), mediaId: t.arg.id({ required: true }) },
        resolve: async (_root, { storeId, mediaId }, context) => {
          const signedIn = requireViewer(context);
          await deleteMedia(
            signedIn.database,
            context.media.storage,
            signedIn.viewer.userId,
            storeId,
            mediaId,
          ).catch(rethrowAsGraphqlError);
          return true;
        },
      }),
    };
  });
}

/**
 * Turns the GraphQL product input into the service's input (no `null`s; ids as strings).
 *
 * @param input - The input as GraphQL parsed it.
 * @returns The service input.
 */
function convertProductInput(
  input: typeof ProductInputType.$inferInput,
): Parameters<typeof createProduct>[3] {
  const { options, variants, ...fields } = removeNullFields(input);
  return {
    ...(fields as Omit<Parameters<typeof createProduct>[3], 'options' | 'variants'>),
    options: (options ?? []).map((option) => ({
      ...(option.id ? { id: option.id } : {}),
      name: option.name,
      values: option.values,
    })),
    variants: variants.map((variant) => {
      const { id, ...rest } = removeNullFields(variant);
      return { ...rest, ...(id ? { id } : {}) };
    }),
  };
}
