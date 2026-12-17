/**
 * Tables of the catalog module (P2-02): products, their options and variants, translations
 * and fixed market prices, and collections (P2-06). Every table is owned by a store (`store_id`, ADR-0014), so a store
 * never sees another's catalog, even within one account. Amounts are integers in minor units
 * (ADR-0016).
 * @module catalog
 */
import {
  createPublicReadPolicies,
  createPublicReadPolicy,
  createStoreScopedPolicies,
} from '@zkzok/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { mediaAssets } from '../media/index.ts';
import {
  stores,
  type MarketCountry,
  type StoreCurrency,
  type StorefrontLanguage,
} from '../stores/index.ts';
import type {
  CollectionCondition,
  CollectionKind,
  CollectionMatch,
  CollectionSortOrder,
  ProductStatus,
} from './rules.ts';

/**
 * An amount column in minor units; JavaScript numbers hold it exactly (`MAX_MINOR_AMOUNT`).
 *
 * @param name - The column's name.
 * @returns The column.
 */
function createMinorAmountColumn(name: string) {
  return bigint(name, { mode: 'number' });
}

/**
 * The `store_id` column naming the store a row belongs to.
 *
 * @returns The column.
 */
function createStoreColumn() {
  return uuid('store_id')
    .notNull()
    .references(() => stores.id, { onDelete: 'restrict' });
}

/**
 * The columns products and collections share: id, store, title, description and handle
 * (unique in the store, a part of the storefront address).
 *
 * @returns The columns.
 */
function createCatalogItemColumns() {
  return {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: createStoreColumn(),
    title: text('title').notNull(),
    /** Sanitized HTML (`sanitizeRichText`), never raw input. */
    descriptionHtml: text('description_html').notNull().default(''),
    handle: text('handle').notNull(),
  };
}

/** A product: its texts in the store's default language, status and organisation. */
export const products = pgTable(
  'products',
  {
    ...createCatalogItemColumns(),
    status: text('status').$type<ProductStatus>().notNull().default('draft'),
    /** When an active product goes on sale; `null` for at once. */
    publishAt: timestamp('publish_at', { withTimezone: true }),
    productType: text('product_type'),
    vendor: text('vendor'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'`),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    /** The product this one was copied from in another store (sync, phase 8). */
    sourceProductId: uuid('source_product_id'),
    /** Who created it; a user of the identity module (no cross-module foreign key). */
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('products_store_handle_unique').on(table.storeId, table.handle),
    // Children reference (id, store_id), so none can point at another store's product.
    unique('products_id_store_unique').on(table.id, table.storeId),
    index('products_store_status_updated_idx').on(table.storeId, table.status, table.updatedAt),
    check('products_status_check', sql`${table.status} in ('draft', 'active', 'archived')`),
    ...createStoreScopedPolicies(table.storeId),
    // The online store reads a product once it is on sale (P3-03, as `isProductPublished`).
    ...createPublicReadPolicies(
      table.storeId,
      sql`${table.status} = 'active' and (${table.publishAt} is null or ${table.publishAt} <= now())`,
    ),
  ],
).enableRLS();

/**
 * A child row's link to its product within the same store: (product_id, store_id) must be
 * a product of that store, and goes with it when it is deleted.
 *
 * @param table - The child table's name, for the constraint name.
 * @param columns - Its `product_id` and `store_id` columns.
 * @returns The foreign key, for the table's extra config.
 */
function createProductReference(
  table: string,
  columns: { productId: AnyPgColumn; storeId: AnyPgColumn },
) {
  return foreignKey({
    name: `${table}_product_fk`,
    columns: [columns.productId, columns.storeId],
    foreignColumns: [products.id, products.storeId],
  }).onDelete('cascade');
}

/**
 * The online store's read policy for a product's child rows: readable when their product is
 * (P3-03). The `exists` runs under the product's own policies, so a draft's rows stay hidden.
 *
 * @param columns - The child table's `store_id` and `product_id` columns.
 * @returns The policies, for the table's extra config.
 * @see createPublicReadPolicies - the shared policy.
 */
function createPublishedProductReadPolicies(columns: {
  storeId: AnyPgColumn;
  productId: AnyPgColumn;
}) {
  return createPublicReadPolicies(
    columns.storeId,
    sql`exists (select 1 from ${products} where ${products.id} = ${columns.productId})`,
  );
}

/** One of a product's options (up to 3), e.g. Color with its values in order. */
export const productOptions = pgTable(
  'product_options',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: createStoreColumn(),
    productId: uuid('product_id').notNull(),
    position: smallint('position').notNull(),
    name: text('name').notNull(),
    values: text('values').array().notNull(),
  },
  (table) => [
    uniqueIndex('product_options_product_position_unique').on(table.productId, table.position),
    createProductReference('product_options', table),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublishedProductReadPolicies(table),
  ],
).enableRLS();

/**
 * A sellable version of a product: one value of each option (none for a product without
 * options), its codes, prices in the store's default currency, and shipping facts. SKUs are
 * unique in a store by a deferrable constraint (migration 0017), so a save may swap them.
 */
export const productVariants = pgTable(
  'product_variants',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    storeId: createStoreColumn(),
    productId: uuid('product_id').notNull(),
    position: smallint('position').notNull(),
    /** One value per option, in option order. */
    optionValues: text('option_values')
      .array()
      .notNull()
      .default(sql`'{}'`),
    sku: text('sku'),
    barcode: text('barcode'),
    priceMinor: createMinorAmountColumn('price_minor').notNull(),
    compareAtPriceMinor: createMinorAmountColumn('compare_at_price_minor'),
    costMinor: createMinorAmountColumn('cost_minor'),
    taxable: boolean('taxable').notNull().default(true),
    trackQuantity: boolean('track_quantity').notNull().default(true),
    continueSellingWhenOutOfStock: boolean('continue_selling_when_out_of_stock')
      .notNull()
      .default(false),
    /** Stock at or below this (and above zero) is low (P2-08). */
    lowStockThreshold: integer('low_stock_threshold').notNull().default(5),
    /** Physical (shipped) or digital. */
    requiresShipping: boolean('requires_shipping').notNull().default(true),
    weightGrams: integer('weight_grams'),
    lengthMm: integer('length_mm'),
    widthMm: integer('width_mm'),
    heightMm: integer('height_mm'),
    /** Harmonized System code, for customs. */
    hsCode: text('hs_code'),
    /** Country of origin (ISO 3166-1 alpha-2). */
    originCountry: text('origin_country'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('product_variants_product_idx').on(table.productId),
    unique('product_variants_id_store_unique').on(table.id, table.storeId),
    createProductReference('product_variants', table),
    check(
      'product_variants_amounts_check',
      sql`${table.priceMinor} >= 0 and coalesce(${table.compareAtPriceMinor}, 0) >= 0 and coalesce(${table.costMinor}, 0) >= 0`,
    ),
    check('product_variants_low_stock_check', sql`${table.lowStockThreshold} >= 0`),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublishedProductReadPolicies(table),
  ],
).enableRLS();

/** Translated names of a product's options and their values, by option id. */
export type OptionTranslations = Record<
  string,
  { readonly name?: string; readonly values?: Readonly<Record<string, string>> }
>;

/** Translated alternative text of a product's images, by media id. */
export type MediaAltTranslations = Readonly<Record<string, string>>;

/** A product's texts in one of the store's other languages (ADR-0016). */
export const productTranslations = pgTable(
  'product_translations',
  {
    storeId: createStoreColumn(),
    productId: uuid('product_id').notNull(),
    locale: text('locale').$type<StorefrontLanguage>().notNull(),
    title: text('title'),
    descriptionHtml: text('description_html'),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    options: jsonb('options').$type<OptionTranslations>().notNull().default({}),
    /** Translated alternative text of the product's images, by media id (P2-05). */
    mediaAlt: jsonb('media_alt').$type<MediaAltTranslations>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.locale] }),
    createProductReference('product_translations', table),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublishedProductReadPolicies(table),
  ],
).enableRLS();

/** A variant's fixed price in one of the store's markets, in that market's currency. */
export const variantMarketPrices = pgTable(
  'variant_market_prices',
  {
    storeId: createStoreColumn(),
    productId: uuid('product_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    market: text('market').$type<MarketCountry>().notNull(),
    currency: text('currency').$type<StoreCurrency>().notNull(),
    priceMinor: createMinorAmountColumn('price_minor').notNull(),
    compareAtPriceMinor: createMinorAmountColumn('compare_at_price_minor'),
  },
  (table) => [
    primaryKey({ columns: [table.variantId, table.market] }),
    index('variant_market_prices_product_idx').on(table.productId),
    createProductReference('variant_market_prices', table),
    foreignKey({
      name: 'variant_market_prices_variant_fk',
      columns: [table.variantId, table.storeId],
      foreignColumns: [productVariants.id, productVariants.storeId],
    }).onDelete('cascade'),
    check(
      'variant_market_prices_amounts_check',
      sql`${table.priceMinor} >= 0 and coalesce(${table.compareAtPriceMinor}, 0) >= 0`,
    ),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublishedProductReadPolicies(table),
  ],
).enableRLS();

/** A product's images, in order; the image itself (and its alternative text) is media's. */
export const productMedia = pgTable(
  'product_media',
  {
    storeId: createStoreColumn(),
    productId: uuid('product_id').notNull(),
    mediaId: uuid('media_id').notNull(),
    position: smallint('position').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.mediaId] }),
    createProductReference('product_media', table),
    foreignKey({
      name: 'product_media_media_fk',
      columns: [table.mediaId, table.storeId],
      foreignColumns: [mediaAssets.id, mediaAssets.storeId],
    }).onDelete('cascade'),
    ...createStoreScopedPolicies(table.storeId),
    ...createPublishedProductReadPolicies(table),
  ],
).enableRLS();

/**
 * A collection of products (P2-06): picked by hand (`collection_products`) or by conditions
 * evaluated when read, so it never goes stale. Its image is one of the store's media assets,
 * checked on save; a deleted image simply stops showing (no cross-module foreign key).
 */
export const collections = pgTable(
  'collections',
  {
    ...createCatalogItemColumns(),
    kind: text('kind').$type<CollectionKind>().notNull(),
    match: text('match').$type<CollectionMatch>().notNull().default('all'),
    conditions: jsonb('conditions').$type<CollectionCondition[]>().notNull().default([]),
    sortOrder: text('sort_order').$type<CollectionSortOrder>().notNull().default('created_desc'),
    /** Shown on the online store; from `publishAt`, if set. */
    published: boolean('published').notNull().default(true),
    publishAt: timestamp('publish_at', { withTimezone: true }),
    imageMediaId: uuid('image_media_id'),
    seoTitle: text('seo_title'),
    seoDescription: text('seo_description'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('collections_store_handle_unique').on(table.storeId, table.handle),
    unique('collections_id_store_unique').on(table.id, table.storeId),
    check('collections_kind_check', sql`${table.kind} in ('manual', 'automated')`),
    check('collections_match_check', sql`${table.match} in ('all', 'any')`),
    ...createStoreScopedPolicies(table.storeId),
    // Shown on the online store once published and its time has come (as `isCollectionVisible`).
    ...createPublicReadPolicies(
      table.storeId,
      sql`${table.published} and (${table.publishAt} is null or ${table.publishAt} <= now())`,
    ),
  ],
).enableRLS();

/** A manual collection's products, in order; both must belong to the same store. */
export const collectionProducts = pgTable(
  'collection_products',
  {
    storeId: createStoreColumn(),
    collectionId: uuid('collection_id').notNull(),
    productId: uuid('product_id').notNull(),
    position: integer('position').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.collectionId, table.productId] }),
    index('collection_products_product_idx').on(table.productId),
    foreignKey({
      name: 'collection_products_collection_fk',
      columns: [table.collectionId, table.storeId],
      foreignColumns: [collections.id, collections.storeId],
    }).onDelete('cascade'),
    createProductReference('collection_products', table),
    ...createStoreScopedPolicies(table.storeId),
    // Readable when both the collection and the product are (each under its own policy).
    ...createPublicReadPolicies(
      table.storeId,
      sql`exists (select 1 from ${collections} where ${collections.id} = ${table.collectionId}) and exists (select 1 from ${products} where ${products.id} = ${table.productId})`,
    ),
  ],
).enableRLS();

/**
 * The online store's read policy on media's table, defined here because its condition is the
 * catalog's (P3-03): a ready image that a readable product or collection shows. Defined on
 * `media_assets` with `.link`, so media keeps no dependency on the catalog.
 */
export const mediaAssetsPublicRead = createPublicReadPolicy(
  mediaAssets.storeId,
  sql`${mediaAssets.status} = 'ready' and (exists (select 1 from ${productMedia} where ${productMedia.mediaId} = ${mediaAssets.id}) or exists (select 1 from ${collections} where ${collections.imageMediaId} = ${mediaAssets.id}))`,
).link(mediaAssets);
