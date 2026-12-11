/**
 * Collections in the admin GraphQL API (P2-06, screens 64 and 65): the list, one collection
 * with its products, a preview of what conditions select, and the changes. Reading needs
 * `products: view`, changing `products: edit`; the services check again themselves.
 * @module catalog
 */
import type { EnumRef, ObjectRef } from '@pothos/core';
import { builder, requireViewer, rethrowAsGraphqlError } from '../../graphql/builder.ts';
import type { MediaAsset } from '../media/index.ts';
import {
  createCollection,
  deleteCollections,
  findStoreCollection,
  listCollections,
  listMatchingProducts,
  setCollectionsPublished,
  updateCollection,
  type CollectionDetails,
  type CollectionListItem,
  type CollectionPreview,
  type CollectionProduct,
} from './collections.ts';
import type { CollectionInput, CollectionRulesInput } from './inputs.ts';
import {
  COLLECTION_CONDITION_FIELDS,
  COLLECTION_KINDS,
  COLLECTION_MATCHES,
  COLLECTION_SORT_ORDERS,
  type CollectionCondition,
  type ProductStatus,
} from './rules.ts';

/** The schema's types, for the shared refs this file receives. */
type GraphqlTypes = typeof builder.$inferSchemaTypes;

/** Types defined with the products that collections reuse. */
export interface CollectionGraphqlRefs {
  readonly mediaImage: ObjectRef<GraphqlTypes, MediaAsset & { position?: number }>;
  readonly productStatus: EnumRef<GraphqlTypes, ProductStatus>;
}

const CollectionKindEnum = builder.enumType('CollectionKind', { values: COLLECTION_KINDS });
const CollectionMatchEnum = builder.enumType('CollectionMatch', { values: COLLECTION_MATCHES });
const CollectionSortOrderEnum = builder.enumType('CollectionSortOrder', {
  values: COLLECTION_SORT_ORDERS,
});
const ConditionFieldEnum = builder.enumType('CollectionConditionField', {
  values: Object.keys(COLLECTION_CONDITION_FIELDS) as (keyof typeof COLLECTION_CONDITION_FIELDS)[],
});
const ConditionOperatorEnum = builder.enumType('CollectionConditionOperator', {
  values: [...new Set(Object.values(COLLECTION_CONDITION_FIELDS).flat())],
});

const ConditionType = builder.objectRef<CollectionCondition>('CollectionCondition').implement({
  fields: (t) => ({
    field: t.field({ type: ConditionFieldEnum, resolve: (condition) => condition.field }),
    operator: t.field({ type: ConditionOperatorEnum, resolve: (condition) => condition.operator }),
    value: t.exposeString('value', {
      description: 'Text; minor units for price; YYYY-MM-DD for created_at; empty when unused.',
    }),
  }),
});

const ConditionInput = builder.inputType('CollectionConditionInput', {
  fields: (t) => ({
    field: t.field({ type: ConditionFieldEnum, required: true }),
    operator: t.field({ type: ConditionOperatorEnum, required: true }),
    value: t.string(),
  }),
});

const CollectionRulesInputType = builder.inputType('CollectionRulesInput', {
  fields: (t) => ({
    match: t.field({ type: CollectionMatchEnum }),
    conditions: t.field({ type: [ConditionInput], required: true }),
    sortOrder: t.field({ type: CollectionSortOrderEnum }),
  }),
});

const CollectionImageInput = builder.inputType('CollectionImageInput', {
  fields: (t) => ({ mediaId: t.id({ required: true }), alt: t.string() }),
});

const CollectionInputType = builder.inputType('CollectionInput', {
  fields: (t) => ({
    title: t.string({ required: true }),
    descriptionHtml: t.string(),
    handle: t.string(),
    kind: t.field({ type: CollectionKindEnum, required: true }),
    match: t.field({ type: CollectionMatchEnum }),
    conditions: t.field({ type: [ConditionInput] }),
    sortOrder: t.field({ type: CollectionSortOrderEnum }),
    published: t.boolean(),
    publishAt: t.field({ type: 'DateTime' }),
    image: t.field({ type: CollectionImageInput }),
    seoTitle: t.string(),
    seoDescription: t.string(),
    productIds: t.idList({ description: 'A manual collection’s products, in order.' }),
  }),
});

/**
 * Turns GraphQL conditions into the service's (no `null` values).
 *
 * @param conditions - As GraphQL parsed them.
 * @returns The service's conditions.
 */
function convertConditionsInput(
  conditions: readonly (typeof ConditionInput.$inferInput)[],
): NonNullable<CollectionRulesInput['conditions']> {
  return conditions.map((condition) => ({
    field: condition.field,
    operator: condition.operator,
    value: condition.value ?? '',
  }));
}

/**
 * Turns the GraphQL collection input into the service's (no `null` values).
 *
 * @param input - As GraphQL parsed it.
 * @returns The service's input.
 */
function convertCollectionInput(input: typeof CollectionInputType.$inferInput): CollectionInput {
  return {
    title: input.title,
    kind: input.kind,
    ...(input.descriptionHtml == null ? {} : { descriptionHtml: input.descriptionHtml }),
    ...(input.handle == null ? {} : { handle: input.handle }),
    ...(input.match == null ? {} : { match: input.match }),
    ...(input.sortOrder == null ? {} : { sortOrder: input.sortOrder }),
    ...(input.published == null ? {} : { published: input.published }),
    conditions: convertConditionsInput(input.conditions ?? []),
    publishAt: input.publishAt ?? null,
    image: input.image ? { mediaId: input.image.mediaId, alt: input.image.alt ?? '' } : null,
    seoTitle: input.seoTitle ?? null,
    seoDescription: input.seoDescription ?? null,
    productIds: (input.productIds ?? []).map(String),
  };
}

/**
 * Registers collections: their types, the queries and the mutations.
 *
 * @param refs - The image and product status types defined with the products.
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see registerCatalogGraphql - which calls it.
 */
export function registerCollectionGraphql(refs: CollectionGraphqlRefs): void {
  const CollectionProductType = builder
    .objectRef<CollectionProduct>('CollectionProduct')
    .implement({
      fields: (t) => ({
        id: t.exposeID('id'),
        title: t.exposeString('title'),
        status: t.field({ type: refs.productStatus, resolve: (item) => item.status }),
        minPriceMinor: t.field({ type: 'MinorAmount', resolve: (item) => item.minPriceMinor }),
        cover: t.field({ type: refs.mediaImage, nullable: true, resolve: (item) => item.cover }),
      }),
    });

  const CollectionType = builder
    .objectRef<CollectionDetails | CollectionListItem>('Collection')
    .implement({
      description: 'A group of products: picked by hand, or by conditions.',
      fields: (t) => ({
        id: t.id({ resolve: ({ collection }) => collection.id }),
        title: t.string({ resolve: ({ collection }) => collection.title }),
        descriptionHtml: t.string({ resolve: ({ collection }) => collection.descriptionHtml }),
        handle: t.string({ resolve: ({ collection }) => collection.handle }),
        kind: t.field({ type: CollectionKindEnum, resolve: ({ collection }) => collection.kind }),
        match: t.field({
          type: CollectionMatchEnum,
          resolve: ({ collection }) => collection.match,
        }),
        conditions: t.field({
          type: [ConditionType],
          resolve: ({ collection }) => collection.conditions,
        }),
        sortOrder: t.field({
          type: CollectionSortOrderEnum,
          resolve: ({ collection }) => collection.sortOrder,
        }),
        published: t.boolean({ resolve: ({ collection }) => collection.published }),
        publishAt: t.field({
          type: 'DateTime',
          nullable: true,
          resolve: ({ collection }) => collection.publishAt,
        }),
        image: t.field({ type: refs.mediaImage, nullable: true, resolve: (item) => item.image }),
        seoTitle: t.string({ nullable: true, resolve: ({ collection }) => collection.seoTitle }),
        seoDescription: t.string({
          nullable: true,
          resolve: ({ collection }) => collection.seoDescription,
        }),
        productCount: t.int({ resolve: (item) => item.productCount }),
        products: t.field({
          type: [CollectionProductType],
          description: 'A manual collection’s products in order (in `collection` only).',
          resolve: (item) => ('products' in item ? item.products : []),
        }),
        createdAt: t.field({ type: 'DateTime', resolve: ({ collection }) => collection.createdAt }),
        updatedAt: t.field({ type: 'DateTime', resolve: ({ collection }) => collection.updatedAt }),
      }),
    });

  const CollectionPreviewType = builder
    .objectRef<CollectionPreview>('CollectionPreview')
    .implement({
      fields: (t) => ({
        total: t.exposeInt('total'),
        items: t.field({ type: [CollectionProductType], resolve: (preview) => preview.items }),
      }),
    });

  builder.queryFields((t) => {
    const readViewScope = (_root: unknown, { storeId }: { storeId: string | number }) => ({
      storeAccess: { id: String(storeId), area: 'products' as const, access: 'view' as const },
    });
    return {
      collections: t.field({
        type: [CollectionType],
        description: 'Screen 64: the store’s collections, newest first.',
        authScopes: readViewScope,
        args: { storeId: t.arg.id({ required: true }) },
        resolve: (_root, { storeId }, context) => {
          const signedIn = requireViewer(context);
          return listCollections(signedIn.database, signedIn.viewer.userId, storeId).catch(
            rethrowAsGraphqlError,
          );
        },
      }),
      collection: t.field({
        type: CollectionType,
        description: 'Screen 65: one collection with its products.',
        authScopes: readViewScope,
        args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
        resolve: (_root, { storeId, id }, context) => {
          const signedIn = requireViewer(context);
          return findStoreCollection(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
            rethrowAsGraphqlError,
          );
        },
      }),
      collectionPreview: t.field({
        type: CollectionPreviewType,
        description: 'The products conditions select, before the collection is saved.',
        authScopes: readViewScope,
        args: {
          storeId: t.arg.id({ required: true }),
          rules: t.arg({ type: CollectionRulesInputType, required: true }),
          first: t.arg.int({ defaultValue: 3 }),
        },
        resolve: (_root, { storeId, rules, first }, context) => {
          const signedIn = requireViewer(context);
          return listMatchingProducts(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            {
              conditions: convertConditionsInput(rules.conditions),
              ...(rules.match == null ? {} : { match: rules.match }),
              ...(rules.sortOrder == null ? {} : { sortOrder: rules.sortOrder }),
            },
            first ?? 3,
          ).catch(rethrowAsGraphqlError);
        },
      }),
    };
  });

  builder.mutationFields((t) => {
    const readEditScope = (_root: unknown, { storeId }: { storeId: string | number }) => ({
      storeAccess: { id: String(storeId), area: 'products' as const, access: 'edit' as const },
    });
    return {
      createCollection: t.field({
        type: CollectionType,
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          input: t.arg({ type: CollectionInputType, required: true }),
        },
        resolve: (_root, { storeId, input }, context) => {
          const signedIn = requireViewer(context);
          return createCollection(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            convertCollectionInput(input),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      updateCollection: t.field({
        type: CollectionType,
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          id: t.arg.id({ required: true }),
          input: t.arg({ type: CollectionInputType, required: true }),
        },
        resolve: (_root, { storeId, id, input }, context) => {
          const signedIn = requireViewer(context);
          return updateCollection(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            id,
            convertCollectionInput(input),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      deleteCollections: t.int({
        description: 'Deletes collections (not their products); returns how many.',
        authScopes: readEditScope,
        args: { storeId: t.arg.id({ required: true }), ids: t.arg.idList({ required: true }) },
        resolve: (_root, { storeId, ids }, context) => {
          const signedIn = requireViewer(context);
          return deleteCollections(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            ids.map(String),
          ).catch(rethrowAsGraphqlError);
        },
      }),
      setCollectionsPublished: t.int({
        description: 'Shows or hides collections on the online store; returns how many changed.',
        authScopes: readEditScope,
        args: {
          storeId: t.arg.id({ required: true }),
          ids: t.arg.idList({ required: true }),
          published: t.arg.boolean({ required: true }),
        },
        resolve: (_root, { storeId, ids, published }, context) => {
          const signedIn = requireViewer(context);
          return setCollectionsPublished(
            signedIn.database,
            signedIn.viewer.userId,
            storeId,
            ids.map(String),
            published,
          ).catch(rethrowAsGraphqlError);
        },
      }),
    };
  });
}
