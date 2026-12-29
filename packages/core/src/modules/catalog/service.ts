/**
 * Product services of the catalog module (P2-02): create, save, read, list, change the
 * status of and delete products with their options and variants, and the values the product
 * filters offer. Each service checks the person's `products` access in the store itself
 * (view to read, edit to write), so it is safe without GraphQL, and runs in the store's
 * context (ADR-0014).
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import {
  and,
  count,
  desc,
  eq,
  inArray,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { listReadyMedia, type MediaAsset } from '../media/index.ts';
import type { StoreCurrency } from '../stores/index.ts';
import {
  CatalogError,
  requireCatalogAccess,
  requireProductDetails,
  runCatalogWrite,
  type ProductDetails,
} from './access.ts';
import {
  PRODUCT_IDS,
  PRODUCT_INPUT,
  PRODUCT_LIST_QUERY,
  parseCatalogInput,
  type ParsedProduct,
  type ProductInput,
  type ProductListQuery,
} from './inputs.ts';
import {
  ARABIC_MARK_CHARACTERS,
  ARABIC_SEARCH_FOLD,
  PRODUCT_LIMITS,
  PRODUCT_STATUSES,
  createHandleWithSuffix,
  createProductHandle,
  normalizeSearchText,
  type ProductStatus,
} from './rules.ts';
import { collections, productMedia, productOptions, products, productVariants } from './schema.ts';
import { matchProductIds, type ProductSearch } from './search-port.ts';

/** A table whose rows have a handle unique in their store (products, collections, pages). */
export type HandleTable = PgTable & {
  readonly id: AnyPgColumn;
  readonly storeId: AnyPgColumn;
  readonly handle: AnyPgColumn;
};

/** A product's address that changed in a save (P3-06d). */
export interface HandleChange {
  readonly storeId: string;
  readonly kind: 'product';
  readonly from: string;
  readonly to: string;
}

/**
 * Hears an address change inside the save's transaction, so what it writes stands or falls
 * with the save. The online store registers one to keep old links working (catalog does not
 * import it).
 */
export type HandleChangeListener = (tx: TenantTransaction, change: HandleChange) => Promise<void>;

/** The registered listeners (see {@link registerHandleChangeListener}). */
const handleChangeListeners = new Set<HandleChangeListener>();

/**
 * Registers a listener for address changes; a module calls it once at start-up (dependency
 * inversion: catalog does not import the module). Registering the same listener again does
 * nothing.
 *
 * @param listener - Hears each change.
 * @returns Nothing.
 * @see connectOnlineStoreToCatalog - the online store's redirects.
 */
export function registerHandleChangeListener(listener: HandleChangeListener): void {
  handleChangeListeners.add(listener);
}

/**
 * Finds a free handle in the store, among the rows of one table: the wanted one, or it with
 * `-2`, `-3`… appended.
 *
 * @param tx - The store's transaction.
 * @param table - Where handles must be unique: `products`, `collections` or the online
 *   store's content pages (P3-06b).
 * @param storeId - The store.
 * @param wanted - The handle asked for.
 * @param ownId - The row keeping its own handle (on save), if any.
 * @returns A handle no other row of the store uses.
 */
export async function findFreeHandle(
  tx: TenantTransaction,
  table: HandleTable,
  storeId: string,
  wanted: string,
  ownId?: string,
): Promise<string> {
  const taken = await tx.execute<{ handle: string }>(
    sql`select ${table.handle} as handle from ${table} where ${and(
      eq(table.storeId, storeId),
      or(eq(table.handle, wanted), sql`${table.handle} ~ ${`^${escapeRegex(wanted)}-[0-9]+$`}`),
      ownId ? ne(table.id, ownId) : undefined,
    )}`,
  );
  const used = new Set([...taken].map((row) => row.handle));
  if (!used.has(wanted)) return wanted;
  for (let suffix = 2; ; suffix += 1) {
    const tail = `-${String(suffix)}`;
    const candidate = createHandleWithSuffix(wanted, tail);
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Escapes a text for a literal match inside `ilike`.
 *
 * @param text - The text.
 * @returns It with `%`, `_` and `\` escaped.
 */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/gu, '\\$&');
}

/** Where a searched text must appear in a value. */
export type SearchTextPlace = 'anywhere' | 'start' | 'end' | 'whole';

/** The `ilike` pattern of each place, around the escaped text. */
const SEARCH_PATTERNS: Readonly<Record<SearchTextPlace, (text: string) => string>> = {
  anywhere: (text) => `%${text}%`,
  start: (text) => `${text}%`,
  end: (text) => `%${text}`,
  whole: (text) => text,
};

/**
 * Matches a text column against what a person typed (P2-12): case ignored, `%` and `_`
 * literal, and Arabic folded on both sides, so "احمر" finds "أحمر" and "قهوه" finds "قهوة".
 *
 * @param column - The column (a missing value reads as empty).
 * @param text - The text to find.
 * @param place - Where it must appear (anywhere by default).
 * @returns The SQL condition.
 * @see normalizeSearchText - the same folding for the typed text.
 * @see escapeLikePattern - the escaping.
 */
export function matchSearchText(
  column: SQLWrapper,
  text: string,
  place: SearchTextPlace = 'anywhere',
): SQL {
  const pattern = SEARCH_PATTERNS[place](escapeLikePattern(normalizeSearchText(text)));
  const from = ARABIC_SEARCH_FOLD.from + ARABIC_MARK_CHARACTERS;
  return sql`translate(coalesce(${column}, ''), ${from}, ${ARABIC_SEARCH_FOLD.to}) ilike ${pattern}`;
}

/**
 * Escapes a text for use inside a PostgreSQL regular expression.
 *
 * @param text - The literal text.
 * @returns The text with regex characters escaped.
 */
export function escapeRegex(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|-]/gu, '\\$&');
}

/**
 * Refuses SKUs used twice in the input or by another product of the store.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param variants - The variants being saved.
 * @param productId - The product being saved (its own SKUs may move between its variants).
 * @returns Nothing.
 * @throws CatalogError `SKU_TAKEN` naming the variant's field.
 */
async function assertSkusFree(
  tx: TenantTransaction,
  storeId: string,
  variants: ParsedProduct['variants'],
  productId?: string,
): Promise<void> {
  const skus = variants.map((variant) => variant.sku);
  const repeated = skus.findIndex((sku, index) => sku !== null && skus.indexOf(sku) !== index);
  if (repeated >= 0) throw new CatalogError('SKU_TAKEN', `variants.${String(repeated)}.sku`);
  const wanted = skus.filter((sku): sku is string => sku !== null);
  if (wanted.length === 0) return;
  const taken = await tx
    .select({ sku: productVariants.sku })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.storeId, storeId),
        inArray(productVariants.sku, wanted),
        productId ? ne(productVariants.productId, productId) : undefined,
      ),
    );
  if (taken.length === 0) return;
  const used = new Set(taken.map((row) => row.sku));
  throw new CatalogError(
    'SKU_TAKEN',
    `variants.${String(skus.findIndex((sku) => used.has(sku)))}.sku`,
  );
}

/**
 * The product's own columns from saved input.
 *
 * @param input - The parsed input.
 * @returns The columns to write (the handle is decided separately).
 */
function readProductColumns(input: ParsedProduct) {
  return {
    title: input.title,
    descriptionHtml: input.descriptionHtml,
    status: input.status,
    publishAt: input.publishAt,
    productType: input.productType,
    vendor: input.vendor,
    tags: input.tags,
    seoTitle: input.seoTitle,
    seoDescription: input.seoDescription,
  };
}

/**
 * Separates a saved variant's id (if it has one) from the columns to write.
 *
 * @param variant - The parsed variant.
 * @param position - Its place in the list.
 * @returns Its id and its columns.
 */
function splitVariantInput(variant: ParsedProduct['variants'][number], position: number) {
  const { id, ...columns } = variant;
  return { id, columns: { ...columns, position } };
}

/**
 * Writes a product's options and variants to match the input: rows with a known id are
 * updated, new ones inserted, and the rest deleted, so a variant keeps its id (and later its
 * stock) across saves.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param productId - The product.
 * @param input - The parsed input.
 * @returns Nothing.
 * @throws CatalogError `VALIDATION` when an id is not one of this product's.
 */
async function syncOptionsAndVariants(
  tx: TenantTransaction,
  storeId: string,
  productId: string,
  input: ParsedProduct,
): Promise<void> {
  const [existingOptions, existingVariants] = await Promise.all([
    tx
      .select({ id: productOptions.id })
      .from(productOptions)
      .where(eq(productOptions.productId, productId)),
    tx
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(eq(productVariants.productId, productId)),
  ]);
  const optionIds = new Set(existingOptions.map((row) => row.id));
  const variantIds = new Set(existingVariants.map((row) => row.id));
  input.options.forEach((option, index) => {
    if (option.id && !optionIds.has(option.id)) {
      throw new CatalogError('VALIDATION', `options.${String(index)}.id`);
    }
  });
  input.variants.forEach((variant, index) => {
    if (variant.id && !variantIds.has(variant.id)) {
      throw new CatalogError('VALIDATION', `variants.${String(index)}.id`);
    }
  });
  const keptOptions = input.options.flatMap((option) => (option.id ? [option.id] : []));
  const keptVariants = input.variants.flatMap((variant) => (variant.id ? [variant.id] : []));
  await tx
    .delete(productOptions)
    .where(
      and(
        eq(productOptions.productId, productId),
        keptOptions.length > 0 ? notInArray(productOptions.id, keptOptions) : undefined,
      ),
    );
  await tx
    .delete(productVariants)
    .where(
      and(
        eq(productVariants.productId, productId),
        keptVariants.length > 0 ? notInArray(productVariants.id, keptVariants) : undefined,
      ),
    );
  // Positions are unique per product: move the kept options out of the way first.
  if (keptOptions.length > 0) {
    await tx
      .update(productOptions)
      .set({ position: sql`${productOptions.position} + ${PRODUCT_LIMITS.options}` })
      .where(eq(productOptions.productId, productId));
  }
  for (const [position, option] of input.options.entries()) {
    const columns = { name: option.name, values: option.values, position };
    await (option.id
      ? tx.update(productOptions).set(columns).where(eq(productOptions.id, option.id))
      : tx.insert(productOptions).values({ ...columns, storeId, productId }));
  }
  const now = new Date();
  for (const [position, variant] of input.variants.entries()) {
    const { id, columns } = splitVariantInput(variant, position);
    await (id
      ? tx
          .update(productVariants)
          .set({ ...columns, updatedAt: now })
          .where(eq(productVariants.id, id))
      : tx.insert(productVariants).values({ ...columns, storeId, productId }));
  }
}

// ---------------------------------------------------------------------------------------
// Services

/**
 * Creates a product with its options and variants. The handle comes from the input or the
 * title, with a number added when taken.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs products: edit).
 * @param storeId - The store.
 * @param input - Fields, options and variants (at least one variant).
 * @returns The product with everything saved.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `SKU_TAKEN`.
 * @see updateProduct - saving it again.
 */
export async function createProduct(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: ProductInput,
): Promise<ProductDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(PRODUCT_INPUT, input);
  return runCatalogWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      await assertSkusFree(tx, storeId, parsed.variants);
      const handle = await findFreeHandle(
        tx,
        products,
        storeId,
        parsed.handle ?? createProductHandle(parsed.title),
      );
      const [product] = await tx
        .insert(products)
        .values({ ...readProductColumns(parsed), handle, storeId, createdBy: userId })
        .returning({ id: products.id });
      if (!product) throw new Error('Product was not created.');
      await syncOptionsAndVariants(tx, storeId, product.id, parsed);
      return requireProductDetails(tx, product.id);
    }),
  );
}

/**
 * Saves a product: its fields, options and variants as sent. Variants sent with their id
 * keep it; those left out are deleted. The handle changes only when one is sent (a taken
 * one is refused, not renumbered, since the merchant chose it).
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs products: edit).
 * @param storeId - The store.
 * @param productId - The product.
 * @param input - Fields, options and variants.
 * @returns The product with everything saved.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `SKU_TAKEN`, `HANDLE_TAKEN`.
 * @see createProduct - the first save.
 */
export async function updateProduct(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
  input: ProductInput,
): Promise<ProductDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(PRODUCT_INPUT, input);
  return runCatalogWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      const { product } = await requireProductDetails(tx, productId);
      await assertSkusFree(tx, storeId, parsed.variants, productId);
      const handle = parsed.handle ?? product.handle;
      if (
        handle !== product.handle &&
        (await findFreeHandle(tx, products, storeId, handle, productId)) !== handle
      ) {
        throw new CatalogError('HANDLE_TAKEN', 'handle');
      }
      await tx
        .update(products)
        .set({ ...readProductColumns(parsed), handle, updatedAt: new Date() })
        .where(eq(products.id, productId));
      if (handle !== product.handle) {
        for (const notifyChange of handleChangeListeners) {
          await notifyChange(tx, { storeId, kind: 'product', from: product.handle, to: handle });
        }
      }
      await syncOptionsAndVariants(tx, storeId, productId, parsed);
      return requireProductDetails(tx, productId);
    }),
  );
}

/**
 * Reads a product with its options, variants, translations and market prices.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @param productId - The product.
 * @returns The details.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findProduct(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productId: string,
): Promise<ProductDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => requireProductDetails(tx, productId));
}

/**
 * The listed product's id inside a correlated subquery. Drizzle writes columns of a
 * single-table select without their table, which inside the subquery would mean the
 * variant's own `id`; this names the outer table explicitly.
 */
export const OUTER_PRODUCT_ID = sql`"products"."id"`;

/** A row of the products list (screen 15). */
export interface ProductListItem {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly status: ProductStatus;
  readonly publishAt: Date | null;
  readonly productType: string | null;
  readonly vendor: string | null;
  readonly tags: string[];
  readonly variantCount: number;
  /** Lowest and highest variant price, in the store's default currency. */
  readonly minPriceMinor: number;
  readonly maxPriceMinor: number;
  /** The first variant's SKU, if any. */
  readonly sku: string | null;
  readonly updatedAt: Date;
  /** The first image, if any (P2-04). */
  readonly cover: MediaAsset | null;
}

/** A page of the products list, with the count of each status tab. */
export interface ProductListPage {
  readonly items: ProductListItem[];
  /** Products matching the query (all pages). */
  readonly total: number;
  /** Products in each tab, for the same search and filters. */
  readonly counts: Readonly<Record<ProductStatus | 'all', number>>;
  readonly page: number;
  readonly pageSize: number;
  /** The currency prices are in (the store's default). */
  readonly currency: StoreCurrency | null;
  /** Variants of every product in the store, whatever the query (the page header). */
  readonly variantTotal: number;
}

/**
 * Reads the first image of each listed product.
 *
 * @param tx - The store's transaction.
 * @param productIds - The listed products.
 * @returns Each product's cover image, by product id (products without one are absent).
 */
export async function readCoverImages(
  tx: TenantTransaction,
  productIds: readonly string[],
): Promise<Map<string, MediaAsset>> {
  if (productIds.length === 0) return new Map();
  const firsts = await tx
    .select({ productId: productMedia.productId, mediaId: productMedia.mediaId })
    .from(productMedia)
    .where(and(inArray(productMedia.productId, [...productIds]), eq(productMedia.position, 0)));
  const assets = new Map(
    (
      await listReadyMedia(
        tx,
        firsts.map((row) => row.mediaId),
      )
    ).map((asset) => [asset.id, asset]),
  );
  return new Map(
    firsts.flatMap(({ productId, mediaId }) => {
      const asset = assets.get(mediaId);
      return asset ? [[productId, asset] as const] : [];
    }),
  );
}

/**
 * Lists a store's products, most recently changed first: by status tab, search (title or
 * SKU) and filters (type, vendor, tag), a page at a time.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @param query - Tab, search, filters and page.
 * @param productSearch - The search engine (P5-11), if any; the database matches without it,
 *   or when it cannot answer.
 * @returns The page, the total and the count per tab.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listProducts(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: ProductListQuery = {},
  productSearch?: ProductSearch,
): Promise<ProductListPage> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  const parsed = parseCatalogInput(PRODUCT_LIST_QUERY, query);
  const filters: SQL[] = [eq(products.storeId, storeId)];
  const found = parsed.search
    ? await productSearch?.findProductIds(storeId, parsed.search, 'admin')
    : null;
  if (found) filters.push(matchProductIds(found));
  else if (parsed.search) {
    const bySku = sql`exists (select 1 from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID} and ${matchSearchText(productVariants.sku, parsed.search)})`;
    filters.push(sql`(${matchSearchText(products.title, parsed.search)} or ${bySku})`);
  }
  if (parsed.productType) filters.push(eq(products.productType, parsed.productType));
  if (parsed.vendor) filters.push(eq(products.vendor, parsed.vendor));
  if (parsed.tag) filters.push(sql`${parsed.tag} = any(${products.tags})`);
  const matching = and(...filters);
  const inTab =
    parsed.status === 'all' ? matching : and(matching, eq(products.status, parsed.status));
  const variantSummary = sql<{ n: number; min: number; max: number; sku: string | null }>`(
    select json_build_object(
      'n', count(*), 'min', coalesce(min(${productVariants.priceMinor}), 0),
      'max', coalesce(max(${productVariants.priceMinor}), 0),
      'sku', (array_agg(${productVariants.sku} order by ${productVariants.position}))[1])
    from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID})`;
  return runInTenantContext(client, scope.context, async (tx) => {
    const [rows, tabs, [variantTotal]] = await Promise.all([
      tx
        .select({
          id: products.id,
          title: products.title,
          handle: products.handle,
          status: products.status,
          publishAt: products.publishAt,
          productType: products.productType,
          vendor: products.vendor,
          tags: products.tags,
          updatedAt: products.updatedAt,
          variants: variantSummary,
        })
        .from(products)
        .where(inTab)
        .orderBy(desc(products.updatedAt), desc(products.id))
        .limit(parsed.pageSize)
        .offset((parsed.page - 1) * parsed.pageSize),
      tx
        .select({ status: products.status, total: count() })
        .from(products)
        .where(matching)
        .groupBy(products.status),
      tx.select({ total: count() }).from(productVariants),
    ]);
    const covers = await readCoverImages(
      tx,
      rows.map((row) => row.id),
    );
    const counts = { all: 0, draft: 0, active: 0, archived: 0 };
    for (const tab of tabs) {
      counts[tab.status] = tab.total;
      counts.all += tab.total;
    }
    return {
      items: rows.map(({ variants, ...row }) => ({
        ...row,
        variantCount: variants.n,
        minPriceMinor: variants.min,
        maxPriceMinor: variants.max,
        sku: variants.sku,
        cover: covers.get(row.id) ?? null,
      })),
      total: counts[parsed.status],
      counts,
      page: parsed.page,
      pageSize: parsed.pageSize,
      currency: scope.store.defaultCurrency,
      variantTotal: variantTotal?.total ?? 0,
    };
  });
}

/**
 * Moves products to a status (activate, archive, back to draft) in one go.
 *
 * @param client - The database client.
 * @param userId - Who changes them (needs products: edit).
 * @param storeId - The store.
 * @param productIds - The products (up to 250); ids not in the store are ignored.
 * @param status - The new status.
 * @returns How many products changed.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function setProductsStatus(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productIds: readonly string[],
  status: ProductStatus,
): Promise<number> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const ids = parseCatalogInput(PRODUCT_IDS, productIds);
  const target = parseCatalogInput(z.enum(PRODUCT_STATUSES), status);
  const changed = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(products)
      .set({ status: target, updatedAt: new Date() })
      .where(and(inArray(products.id, ids), ne(products.status, target)))
      .returning({ id: products.id }),
  );
  return changed.length;
}

/** What a deletion removed, and the images it released (P2-09). */
export interface CatalogDeletion {
  readonly deleted: number;
  /** Titles of the deleted items, for the audit log. */
  readonly titles: string[];
  /** Images the deleted items used; some may still be used elsewhere. */
  readonly releasedMediaIds: string[];
}

/**
 * Deletes products (their variants, options, translations and images' places go with them),
 * and tells which images they released, so the caller can have unused images cleaned up.
 *
 * @param client - The database client.
 * @param userId - Who deletes them (needs products: edit).
 * @param storeId - The store.
 * @param productIds - The products (up to 250); ids not in the store are ignored.
 * @returns How many were deleted, and their images.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see listUsedMediaIds - which released images something still uses.
 */
export async function deleteProducts(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productIds: readonly string[],
): Promise<CatalogDeletion> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const ids = parseCatalogInput(PRODUCT_IDS, productIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const images = await tx
      .select({ mediaId: productMedia.mediaId })
      .from(productMedia)
      .where(inArray(productMedia.productId, ids));
    const deleted = await tx
      .delete(products)
      .where(inArray(products.id, ids))
      .returning({ id: products.id, title: products.title });
    return {
      deleted: deleted.length,
      titles: deleted.map((row) => row.title),
      releasedMediaIds: [...new Set(images.map((row) => row.mediaId))],
    };
  });
}

/**
 * Tells which of some images a product or a collection of the store still uses, so a
 * cleanup deletes only the others (P2-09).
 *
 * @param tx - A transaction in the store's context.
 * @param mediaIds - The images.
 * @returns The ones still in use.
 */
export async function listUsedMediaIds(
  tx: TenantTransaction,
  mediaIds: readonly string[],
): Promise<Set<string>> {
  if (mediaIds.length === 0) return new Set();
  const [onProducts, onCollections] = await Promise.all([
    tx
      .selectDistinct({ id: productMedia.mediaId })
      .from(productMedia)
      .where(inArray(productMedia.mediaId, [...mediaIds])),
    tx
      .selectDistinct({ id: collections.imageMediaId })
      .from(collections)
      .where(inArray(collections.imageMediaId, [...mediaIds])),
  ]);
  return new Set([...onProducts, ...onCollections].flatMap((row) => (row.id ? [row.id] : [])));
}

/**
 * Sorts filter values for display.
 *
 * @param values - The values, if any.
 * @returns A sorted copy.
 */
function sortValues(values: readonly string[] | undefined): string[] {
  return [...(values ?? [])].sort((a, b) => a.localeCompare(b));
}

/** Values the product filters offer (screen 15), each sorted. */
export interface CatalogFacets {
  readonly productTypes: string[];
  readonly vendors: string[];
  readonly tags: string[];
}

/**
 * Lists the product types, vendors and tags a store's products use, for the filters and
 * the editor's suggestions.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @returns The values in use, sorted.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listCatalogFacets(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<CatalogFacets> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  const [row] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .select({
        productTypes: sql<
          string[]
        >`coalesce(array_agg(distinct ${products.productType}) filter (where ${products.productType} is not null), '{}')`,
        vendors: sql<
          string[]
        >`coalesce(array_agg(distinct ${products.vendor}) filter (where ${products.vendor} is not null), '{}')`,
        tags: sql<
          string[]
        >`coalesce((select array_agg(distinct tag) from ${products} as p, unnest(p.tags) as tag), '{}')`,
      })
      .from(products),
  );
  return {
    productTypes: sortValues(row?.productTypes),
    vendors: sortValues(row?.vendors),
    tags: sortValues(row?.tags),
  };
}
