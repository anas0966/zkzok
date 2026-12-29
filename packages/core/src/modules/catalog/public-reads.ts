/**
 * The catalog's reads for the online store (P3-03). They run in the public context
 * (`runInPublicStoreContext`), where row-level security shows only what is on sale: active
 * products whose time has come, visible collections and their ready images. So the
 * collections' own conditions and orders apply unchanged, and every count is of published
 * products only. Nothing here checks a person: there is none.
 * @module catalog
 */
import type { TenantTransaction } from '@zkzok/db';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { MediaAsset } from '../media/index.ts';
import type { MarketCountry, StorefrontLanguage } from '../stores/index.ts';
import { requireProductDetails, type ProductDetails } from './access.ts';
import { readCollectionImages, readCollectionProducts, type Collection } from './collections.ts';
import { matchProductIds } from './search-port.ts';
import {
  buildProductFilterCondition,
  type ProductFilters,
  type ShownPriceMarket,
} from './filters.ts';
import type { CollectionSortOrder } from './rules.ts';
import {
  collections,
  products,
  productTranslations,
  productVariants,
  variantMarketPrices,
} from './schema.ts';
import { matchSearchText, OUTER_PRODUCT_ID } from './service.ts';

/** A product as a list shows it. */
export interface PublishedProductRow {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  /** Its first image, if ready. */
  readonly cover: MediaAsset | null;
}

/** What `listPublishedProducts` filters and orders by. */
export interface PublishedProductQuery {
  /** Words in the title (in any language the product has). */
  readonly search?: string;
  /**
   * The search engine's answer for `search` (P5-11, ADR-0034): its products, most relevant
   * first. Given, it replaces the title match; `relevance` orders by it, else `sortOrder`.
   */
  readonly searchIds?: { readonly ids: readonly string[]; readonly relevance: boolean };
  /** Only this collection's products. */
  readonly collection?: Collection;
  /** The order; `manual` needs a manual collection, else the newest come first. */
  readonly sortOrder: CollectionSortOrder;
  /** The shopper's filters, and the market whose shown price they use (P3-05b). */
  readonly filters?: { readonly chosen: ProductFilters; readonly market: ShownPriceMarket };
  readonly offset: number;
  readonly limit: number;
}

/**
 * Lists published products a page at a time: all of them, a search, or a collection's
 * (its picked products, or those meeting its conditions), in the order asked, narrowed by
 * the shopper's filters (P3-05b).
 *
 * @param tx - A public store transaction.
 * @param query - Search, collection, order and page.
 * @returns The page's products and how many match in all.
 * @see readCollectionProducts - the shared read (conditions, orders, covers).
 * @see buildProductFilterCondition - the filters.
 */
export async function listPublishedProducts(
  tx: TenantTransaction,
  query: PublishedProductQuery,
): Promise<{ readonly total: number; readonly items: PublishedProductRow[] }> {
  const matchTranslatedTitle = (search: string) =>
    sql`exists (select 1 from ${productTranslations} where ${productTranslations.productId} = ${OUTER_PRODUCT_ID} and ${matchSearchText(productTranslations.title, search)})`;
  const { total, items } = await readCollectionProducts(tx, {
    membership: query.collection
      ? { ...query.collection, collectionId: query.collection.id }
      : null,
    sortOrder: query.sortOrder,
    ...(query.searchIds?.relevance ? { relevance: query.searchIds.ids } : {}),
    filter: and(
      query.searchIds
        ? matchProductIds(query.searchIds.ids)
        : query.search
          ? sql`(${matchSearchText(products.title, query.search)} or ${matchTranslatedTitle(query.search)})`
          : undefined,
      query.filters
        ? buildProductFilterCondition(query.filters.chosen, query.filters.market)
        : undefined,
    ),
    limit: query.limit,
    offset: query.offset,
  });
  return {
    total,
    items: items.map(({ id, handle, title, vendor, productType, cover }) => ({
      id,
      handle,
      title,
      vendor,
      productType,
      cover,
    })),
  };
}

/**
 * Reads a published product by its address, with its options, variants, translations,
 * market prices and ready images.
 *
 * @param tx - A public store transaction.
 * @param handle - The product's handle.
 * @returns The details, or null when no published product has it.
 * @see requireProductDetails - the same read the admin uses.
 */
export async function findPublishedProduct(
  tx: TenantTransaction,
  handle: string,
): Promise<ProductDetails | null> {
  const [row] = await tx
    .select({ id: products.id })
    .from(products)
    .where(eq(products.handle, handle));
  return row ? requireProductDetails(tx, row.id) : null;
}

/**
 * Reads the published products some variants belong to, with their details (a cart's lines,
 * P4-04). The public policies leave out a variant whose product is not on sale.
 *
 * @param tx - A public store transaction.
 * @param variantIds - The variants.
 * @returns The products' details, once each.
 * @see findPublishedProduct - one product by its address.
 */
export async function listPublishedVariantProducts(
  tx: TenantTransaction,
  variantIds: readonly string[],
): Promise<ProductDetails[]> {
  if (variantIds.length === 0) return [];
  const rows = await tx
    .selectDistinct({ productId: productVariants.productId })
    .from(productVariants)
    .where(inArray(productVariants.id, [...variantIds]));
  return Promise.all(rows.map((row) => requireProductDetails(tx, row.productId)));
}

/** A published product's variant as a list needs it: prices and whether it sells when out. */
export interface PublishedVariantRow {
  readonly id: string;
  readonly productId: string;
  readonly priceMinor: number;
  readonly compareAtPriceMinor: number | null;
  readonly trackQuantity: boolean;
  readonly continueSellingWhenOutOfStock: boolean;
}

/**
 * Reads the variants of some published products, in their order.
 *
 * @param tx - A public store transaction.
 * @param productIds - The products.
 * @returns Their variants.
 */
export async function listPublishedVariants(
  tx: TenantTransaction,
  productIds: readonly string[],
): Promise<PublishedVariantRow[]> {
  if (productIds.length === 0) return [];
  return tx
    .select({
      id: productVariants.id,
      productId: productVariants.productId,
      priceMinor: productVariants.priceMinor,
      compareAtPriceMinor: productVariants.compareAtPriceMinor,
      trackQuantity: productVariants.trackQuantity,
      continueSellingWhenOutOfStock: productVariants.continueSellingWhenOutOfStock,
    })
    .from(productVariants)
    .where(inArray(productVariants.productId, [...productIds]))
    .orderBy(asc(productVariants.productId), asc(productVariants.position));
}

/**
 * Reads the fixed prices of some variants in one market.
 *
 * @param tx - A public store transaction.
 * @param variantIds - The variants.
 * @param market - The market.
 * @returns The prices, in the market's currency.
 */
export async function listVariantMarketPrices(
  tx: TenantTransaction,
  variantIds: readonly string[],
  market: MarketCountry,
): Promise<(typeof variantMarketPrices.$inferSelect)[]> {
  if (variantIds.length === 0) return [];
  return tx
    .select()
    .from(variantMarketPrices)
    .where(
      and(
        inArray(variantMarketPrices.variantId, [...variantIds]),
        eq(variantMarketPrices.market, market),
      ),
    );
}

/**
 * Reads the titles of some products in one language, for lists.
 *
 * @param tx - A public store transaction.
 * @param productIds - The products.
 * @param locale - The language.
 * @returns The translated titles by product (only those translated).
 */
export async function listProductTitleTranslations(
  tx: TenantTransaction,
  productIds: readonly string[],
  locale: StorefrontLanguage,
): Promise<Map<string, string>> {
  if (productIds.length === 0) return new Map();
  const rows = await tx
    .select({ productId: productTranslations.productId, title: productTranslations.title })
    .from(productTranslations)
    .where(
      and(
        inArray(productTranslations.productId, [...productIds]),
        eq(productTranslations.locale, locale),
      ),
    );
  return new Map(rows.flatMap((row) => (row.title ? [[row.productId, row.title] as const] : [])));
}

/** A visible collection with its ready image. */
export interface VisibleCollection {
  readonly collection: Collection;
  readonly image: MediaAsset | null;
}

/**
 * Lists the visible collections, by title.
 *
 * @param tx - A public store transaction.
 * @returns The collections and their images.
 */
export async function listVisibleCollections(tx: TenantTransaction): Promise<VisibleCollection[]> {
  const rows = await tx
    .select()
    .from(collections)
    .orderBy(asc(sql`lower(${collections.title})`), asc(collections.id));
  const images = await readCollectionImages(tx, rows);
  return rows.map((collection) => ({
    collection,
    image: collection.imageMediaId ? (images.get(collection.imageMediaId) ?? null) : null,
  }));
}

/**
 * Reads a visible collection by its address.
 *
 * @param tx - A public store transaction.
 * @param handle - The collection's handle.
 * @returns It and its image, or null.
 */
export async function findVisibleCollection(
  tx: TenantTransaction,
  handle: string,
): Promise<VisibleCollection | null> {
  const rows = await tx.select().from(collections).where(eq(collections.handle, handle));
  const [collection] = rows;
  if (!collection) return null;
  const images = await readCollectionImages(tx, rows);
  return {
    collection,
    image: collection.imageMediaId ? (images.get(collection.imageMediaId) ?? null) : null,
  };
}

/** A published product or visible collection's address for a sitemap, and when it changed. */
export interface PublishedPath {
  readonly handle: string;
  readonly updatedAt: Date;
}

/**
 * Lists published products' addresses a page at a time, oldest first, for the sitemap
 * (P3-09): only the handle and the last change, far lighter than a list's cards.
 *
 * @param tx - A public store transaction (row-level security shows published products only).
 * @param page - The page.
 * @param page.offset - Products to skip.
 * @param page.limit - Products to read.
 * @returns The page and how many products there are.
 * @see listPublishedProducts - the shoppers' lists.
 */
export async function listPublishedProductPaths(
  tx: TenantTransaction,
  page: { readonly offset: number; readonly limit: number },
): Promise<{ readonly total: number; readonly items: PublishedPath[] }> {
  const [count] = await tx.select({ total: sql<number>`count(*)::int` }).from(products);
  const items = await tx
    .select({ handle: products.handle, updatedAt: products.updatedAt })
    .from(products)
    .orderBy(asc(products.createdAt), asc(products.id))
    .offset(page.offset)
    .limit(page.limit);
  return { total: count?.total ?? 0, items };
}

/**
 * Lists the visible collections' addresses, by handle, for the sitemap (P3-09).
 *
 * @param tx - A public store transaction (row-level security shows visible ones only).
 * @returns The addresses.
 */
export async function listVisibleCollectionPaths(tx: TenantTransaction): Promise<PublishedPath[]> {
  return tx
    .select({ handle: collections.handle, updatedAt: collections.updatedAt })
    .from(collections)
    .orderBy(asc(collections.handle));
}
