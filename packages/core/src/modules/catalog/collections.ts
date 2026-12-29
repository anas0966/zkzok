/**
 * Collections of the catalog module (P2-06, screens 64 and 65): manual collections hold
 * products picked in order; automated ones hold the products that meet their conditions,
 * evaluated when read (so they never go stale). Each service checks the person's `products`
 * access in the store and runs in the store's context (ADR-0014). Conditions become SQL with
 * bound values only; fields and operators come from fixed lists (`COLLECTION_CONDITION_FIELDS`).
 * @module catalog
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, asc, count, desc, eq, gte, inArray, lt, not, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { listReadyMedia, saveMediaAltTexts, type MediaAsset } from '../media/index.ts';
import { CatalogError, requireCatalogAccess, runCatalogWrite } from './access.ts';
import {
  COLLECTION_INPUT,
  COLLECTION_RULES_INPUT,
  PRODUCT_IDS,
  parseCatalogInput,
  type CollectionInput,
  type CollectionRulesInput,
  type ParsedCollection,
} from './inputs.ts';
import {
  createProductHandle,
  type CollectionCondition,
  type CollectionConditionOperator,
  type CollectionKind,
  type CollectionMatch,
  type CollectionSortOrder,
  type ProductStatus,
} from './rules.ts';
import { collectionProducts, collections, products, productVariants } from './schema.ts';
import { buildProductIdArray, matchProductIds } from './search-port.ts';
import {
  OUTER_PRODUCT_ID,
  findFreeHandle,
  matchSearchText,
  readCoverImages,
  type CatalogDeletion,
} from './service.ts';

export type Collection = typeof collections.$inferSelect;

/** A product as collections show it: enough for a row with its picture and price. */
export interface CollectionProduct {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly status: ProductStatus;
  readonly vendor: string | null;
  readonly productType: string | null;
  /** Lowest variant price, in the store's default currency. */
  readonly minPriceMinor: number;
  readonly cover: MediaAsset | null;
}

/** A collection with everything the editor shows (screen 65). */
export interface CollectionDetails {
  readonly collection: Collection;
  /** Its image, while it is still one of the store's ready images. */
  readonly image: MediaAsset | null;
  /** A manual collection's products in order (empty for an automated one). */
  readonly products: CollectionProduct[];
  /** How many products it holds now. */
  readonly productCount: number;
}

/** A row of the collections list (screen 64). */
export interface CollectionListItem {
  readonly collection: Collection;
  readonly image: MediaAsset | null;
  readonly productCount: number;
}

/** Products an automated collection would hold, before it is saved (screen 65). */
export interface CollectionPreview {
  readonly total: number;
  readonly items: CollectionProduct[];
}

/** The columns a condition on a product's own text can test. */
const TEXT_COLUMNS = {
  title: products.title,
  product_type: products.productType,
  vendor: products.vendor,
} as const;

/** How many collections a store lists at once (screen 64 shows them all). */
const COLLECTION_LIST_LIMIT = 250;

/**
 * Tests whether a product has a variant meeting a condition.
 *
 * @param test - The condition on the variant.
 * @returns An `exists` over the product's variants.
 */
function matchAnyVariant(test: SQL): SQL {
  return sql`exists (select 1 from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID} and ${test})`;
}

/**
 * Compares a number in SQL with a condition's value (`greater_than`, `less_than`, `equals`).
 *
 * @param left - The number being tested (a column or an expression).
 * @param operator - The operator (a numeric one).
 * @param value - The validated whole number, as text.
 * @returns The SQL test, with the value bound.
 */
function buildNumberComparison(
  left: SQL | typeof productVariants.priceMinor,
  operator: CollectionConditionOperator,
  value: string,
): SQL {
  const number = Number(value);
  if (operator === 'greater_than') return sql`${left} > ${number}`;
  if (operator === 'less_than') return sql`${left} < ${number}`;
  return sql`${left} = ${number}`;
}

/**
 * Builds the available stock of a set of variants as SQL. Inventory owns stock, so it provides
 * this (catalog never reads inventory tables): catalog passes the product's variant ids.
 */
export type ProductStockSource = (variantIds: SQL) => SQL;

/** The registered stock source (see {@link registerProductStockSource}). */
let buildProductStock: ProductStockSource | null = null;

/**
 * Registers how stock is summed for `inventory_stock` conditions; the inventory module calls it
 * once at start-up (dependency inversion: catalog does not import inventory).
 *
 * @param source - Builds the available stock of the given variant ids.
 * @returns Nothing.
 * @see connectInventoryToCatalog - the inventory side.
 */
export function registerProductStockSource(source: ProductStockSource): void {
  buildProductStock = source;
}

/**
 * Builds the available stock of some variants from the registered source (inventory's).
 *
 * @param variantIds - SQL giving the variant ids (a subquery or a column).
 * @returns The SQL sum.
 * @throws Error when no source is registered (inventory not connected).
 * @see registerProductStockSource - the source.
 */
export function buildVariantStock(variantIds: SQL): SQL {
  if (!buildProductStock) throw new Error('No product stock source is registered.');
  return buildProductStock(variantIds);
}

/**
 * Turns one condition into SQL on `products`, with its value bound (never spliced in).
 * Text comparisons ignore case.
 *
 * @param condition - A validated condition.
 * @returns The SQL test.
 * @see buildCollectionFilter - joining them.
 */
export function buildConditionFilter(condition: CollectionCondition): SQL {
  const { field, operator, value } = condition;
  if (field === 'tag') {
    const tagged = sql`exists (select 1 from unnest(${products.tags}) as tag where lower(tag) = lower(${value}))`;
    return operator === 'equals' ? tagged : not(tagged);
  }
  if (field === 'price') {
    return matchAnyVariant(buildNumberComparison(productVariants.priceMinor, operator, value));
  }
  if (field === 'inventory_stock') {
    const stock = buildVariantStock(
      sql`select ${productVariants.id} from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID}`,
    );
    return buildNumberComparison(stock, operator, value);
  }
  if (field === 'compare_at_price') {
    const set = matchAnyVariant(sql`${productVariants.compareAtPriceMinor} is not null`);
    return operator === 'is_set' ? set : not(set);
  }
  if (field === 'created_at') {
    const day = new Date(`${value}T00:00:00Z`);
    return operator === 'after' ? gte(products.createdAt, day) : lt(products.createdAt, day);
  }
  const places = {
    equals: 'whole',
    not_equals: 'whole',
    contains: 'anywhere',
    not_contains: 'anywhere',
    starts_with: 'start',
    ends_with: 'end',
  } as const;
  const matches = matchSearchText(
    TEXT_COLUMNS[field],
    value,
    places[operator as keyof typeof places],
  );
  return operator === 'not_equals' || operator === 'not_contains' ? not(matches) : matches;
}

/**
 * Joins a collection's conditions: every one, or any one.
 *
 * @param match - `all` or `any`.
 * @param conditions - Validated conditions (at least one).
 * @returns The SQL test on `products`.
 * @see buildConditionFilter - each condition.
 */
export function buildCollectionFilter(
  match: CollectionMatch,
  conditions: readonly CollectionCondition[],
): SQL {
  const tests = conditions.map(buildConditionFilter);
  return (match === 'all' ? and(...tests) : or(...tests)) ?? sql`false`;
}

/**
 * The order of a collection's products. Ties fall back to the newest first, then the id.
 *
 * @param sortOrder - The collection's order (`manual` uses the picked positions).
 * @returns The ORDER BY terms.
 */
function buildCollectionOrder(sortOrder: CollectionSortOrder): SQL[] {
  const lowestPrice = sql`(select min(${productVariants.priceMinor}) from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID})`;
  const ties = [desc(products.createdAt), desc(products.id)];
  const orders: Record<CollectionSortOrder, SQL[]> = {
    manual: [asc(collectionProducts.position), ...ties],
    title_asc: [asc(sql`lower(${products.title})`), ...ties],
    title_desc: [desc(sql`lower(${products.title})`), ...ties],
    price_asc: [asc(lowestPrice), ...ties],
    price_desc: [desc(lowestPrice), ...ties],
    created_desc: ties,
    created_asc: [asc(products.createdAt), asc(products.id)],
  };
  return orders[sortOrder];
}

/** Which products a collection holds: its picked ones, or those meeting its conditions. */
export interface CollectionMembership {
  readonly kind: CollectionKind;
  readonly collectionId?: string;
  readonly match: CollectionMatch;
  readonly conditions: readonly CollectionCondition[];
  readonly sortOrder: CollectionSortOrder;
}

/**
 * Tells as SQL on `products` whether a product is in a collection: picked (manual), or meeting
 * its conditions. For counts and filters, where the manual order's join is not needed.
 *
 * @param membership - The collection's membership, or null for every product.
 * @returns The SQL test, or undefined for every product.
 * @see buildCollectionFilter - an automated collection's conditions.
 */
export function buildMembershipCondition(membership: CollectionMembership | null): SQL | undefined {
  if (!membership) return undefined;
  if (membership.kind !== 'manual') {
    return buildCollectionFilter(membership.match, membership.conditions);
  }
  return sql`exists (select 1 from ${collectionProducts} where ${collectionProducts.collectionId} = ${membership.collectionId ?? ''} and ${collectionProducts.productId} = ${OUTER_PRODUCT_ID})`;
}

/** Which products `readCollectionProducts` reads, in what order, and how many. */
export interface CollectionProductQuery {
  /** A collection's membership; null for every product. */
  readonly membership: CollectionMembership | null;
  /** The order; `manual` needs a manual collection, else the newest come first. */
  readonly sortOrder: CollectionSortOrder;
  /** A further condition on `products` (a search, the shopper's filters). */
  readonly filter?: SQL | undefined;
  /** The most to read (`null` for all). */
  readonly limit: number | null;
  /** How many to skip first. */
  readonly offset?: number;
  /**
   * Only these products, most relevant first: the search engine's ranking (P5-11,
   * ADR-0034); `sortOrder` is then not used.
   */
  readonly relevance?: readonly string[];
}

/**
 * Reads products in order, with how many there are in all: a collection's (its picked ones
 * or those meeting its conditions), or all, optionally narrowed. The admin's collection
 * screens and the online store's lists (P3-03) share it.
 *
 * @param tx - The store's transaction (or a public store transaction).
 * @param query - Membership, order, filter and page.
 * @returns The products and the total.
 * @see buildCollectionFilter - an automated collection's conditions.
 */
export async function readCollectionProducts(
  tx: TenantTransaction,
  query: CollectionProductQuery,
): Promise<CollectionPreview> {
  const { membership } = query;
  const manual = membership?.kind === 'manual';
  const where = and(
    manual
      ? eq(collectionProducts.collectionId, membership.collectionId ?? '')
      : membership
        ? buildCollectionFilter(membership.match, membership.conditions)
        : undefined,
    query.filter,
    query.relevance ? matchProductIds(query.relevance) : undefined,
  );
  const sortOrder = query.sortOrder === 'manual' && !manual ? 'created_desc' : query.sortOrder;
  const order =
    query.relevance && query.relevance.length > 0
      ? [
          sql`array_position(${buildProductIdArray(query.relevance)}, ${products.id})`,
          desc(products.createdAt),
          desc(products.id),
        ]
      : buildCollectionOrder(sortOrder);
  const lowestPrice = sql<number>`coalesce((select min(${productVariants.priceMinor}) from ${productVariants} where ${productVariants.productId} = ${OUTER_PRODUCT_ID}), 0)`;
  const columns = {
    id: products.id,
    title: products.title,
    handle: products.handle,
    status: products.status,
    vendor: products.vendor,
    productType: products.productType,
    minPriceMinor: lowestPrice.mapWith(Number),
  };
  const rowsQuery = manual
    ? tx
        .select(columns)
        .from(products)
        .innerJoin(collectionProducts, eq(collectionProducts.productId, products.id))
        .where(where)
        .orderBy(...order)
    : tx
        .select(columns)
        .from(products)
        .where(where)
        .orderBy(...order);
  const totalQuery = manual
    ? tx
        .select({ total: count() })
        .from(products)
        .innerJoin(collectionProducts, eq(collectionProducts.productId, products.id))
        .where(where)
    : tx.select({ total: count() }).from(products).where(where);
  const paged =
    query.limit === null ? rowsQuery : rowsQuery.limit(query.limit).offset(query.offset ?? 0);
  const [rows, [total]] = await Promise.all([paged, totalQuery]);
  const covers = await readCoverImages(
    tx,
    rows.map((row) => row.id),
  );
  return {
    total: total?.total ?? 0,
    items: rows.map((row) => ({ ...row, cover: covers.get(row.id) ?? null })),
  };
}

/**
 * Reads collections' images that are still ready, by media id.
 *
 * @param tx - The store's transaction.
 * @param rows - The collections.
 * @returns Their images.
 */
export async function readCollectionImages(
  tx: TenantTransaction,
  rows: readonly Collection[],
): Promise<Map<string, MediaAsset>> {
  const ids = rows.flatMap((row) => (row.imageMediaId ? [row.imageMediaId] : []));
  if (ids.length === 0) return new Map();
  return new Map((await listReadyMedia(tx, ids)).map((asset) => [asset.id, asset]));
}

/**
 * Reads a collection with its image and products, or refuses.
 *
 * @param tx - The store's transaction.
 * @param collectionId - The collection.
 * @returns The details.
 * @throws CatalogError `NOT_FOUND`.
 */
async function requireCollectionDetails(
  tx: TenantTransaction,
  collectionId: string,
): Promise<CollectionDetails> {
  const [collection] = z.uuid().safeParse(collectionId).success
    ? await tx.select().from(collections).where(eq(collections.id, collectionId))
    : [];
  if (!collection) throw new CatalogError('NOT_FOUND');
  const [images, members] = await Promise.all([
    readCollectionImages(tx, [collection]),
    readCollectionProducts(tx, {
      membership: { ...collection, collectionId },
      sortOrder: collection.sortOrder,
      limit: null,
    }),
  ]);
  return {
    collection,
    image: collection.imageMediaId ? (images.get(collection.imageMediaId) ?? null) : null,
    products: collection.kind === 'manual' ? members.items : [],
    productCount: members.total,
  };
}

/**
 * Checks a collection's image and picked products against the store, then saves the image's
 * alternative text and the picked products in order.
 *
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param collectionId - The collection.
 * @param parsed - The validated input.
 * @returns Nothing.
 * @throws CatalogError `VALIDATION` (`image.mediaId`, `productIds.<n>`).
 */
async function syncCollectionContents(
  tx: TenantTransaction,
  storeId: string,
  collectionId: string,
  parsed: ParsedCollection,
): Promise<void> {
  if (parsed.image) {
    const [ready] = await listReadyMedia(tx, [parsed.image.mediaId]);
    if (!ready) throw new CatalogError('VALIDATION', 'image.mediaId');
    await saveMediaAltTexts(tx, [parsed.image]);
  }
  await tx.delete(collectionProducts).where(eq(collectionProducts.collectionId, collectionId));
  if (parsed.kind !== 'manual' || parsed.productIds.length === 0) return;
  const found = new Set(
    (
      await tx
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, parsed.productIds))
    ).map((row) => row.id),
  );
  const missing = parsed.productIds.findIndex((id) => !found.has(id));
  if (missing >= 0) throw new CatalogError('VALIDATION', `productIds.${String(missing)}`);
  await tx.insert(collectionProducts).values(
    parsed.productIds.map((productId, position) => ({
      storeId,
      collectionId,
      productId,
      position,
    })),
  );
}

/**
 * The columns a save writes (the handle is decided separately).
 *
 * @param parsed - The validated input.
 * @returns The columns.
 */
function readCollectionColumns(parsed: ParsedCollection) {
  const automated = parsed.kind === 'automated';
  return {
    title: parsed.title,
    descriptionHtml: parsed.descriptionHtml,
    kind: parsed.kind,
    match: parsed.match,
    conditions: automated ? parsed.conditions : [],
    sortOrder: parsed.sortOrder,
    published: parsed.published,
    publishAt: parsed.publishAt,
    imageMediaId: parsed.image?.mediaId ?? null,
    seoTitle: parsed.seoTitle,
    seoDescription: parsed.seoDescription,
  };
}

/**
 * Creates a collection; a taken handle gets a number appended.
 *
 * @param client - The database client.
 * @param userId - Who creates it (needs products: edit).
 * @param storeId - The store.
 * @param input - Its texts, kind, conditions or products, visibility, image and listing.
 * @returns The collection with its products.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see updateCollection - saving it again.
 */
export async function createCollection(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: CollectionInput,
): Promise<CollectionDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(COLLECTION_INPUT, input);
  return runCatalogWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      const handle = await findFreeHandle(
        tx,
        collections,
        storeId,
        parsed.handle ?? createProductHandle(parsed.title),
      );
      const [created] = await tx
        .insert(collections)
        .values({ ...readCollectionColumns(parsed), handle, storeId })
        .returning({ id: collections.id });
      if (!created) throw new Error('Collection was not created.');
      await syncCollectionContents(tx, storeId, created.id, parsed);
      return requireCollectionDetails(tx, created.id);
    }),
  );
}

/**
 * Saves a collection as sent (its picked products are replaced). The handle changes only
 * when one is sent; a taken one is refused, since the merchant chose it.
 *
 * @param client - The database client.
 * @param userId - Who saves it (needs products: edit).
 * @param storeId - The store.
 * @param collectionId - The collection.
 * @param input - Its texts, kind, conditions or products, visibility, image and listing.
 * @returns The collection with its products.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`, `HANDLE_TAKEN`.
 * @see createCollection - the first save.
 */
export async function updateCollection(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  collectionId: string,
  input: CollectionInput,
): Promise<CollectionDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const parsed = parseCatalogInput(COLLECTION_INPUT, input);
  return runCatalogWrite(() =>
    runInTenantContext(client, scope.context, async (tx) => {
      const { collection } = await requireCollectionDetails(tx, collectionId);
      const handle = parsed.handle ?? collection.handle;
      if (
        handle !== collection.handle &&
        (await findFreeHandle(tx, collections, storeId, handle, collectionId)) !== handle
      ) {
        throw new CatalogError('HANDLE_TAKEN', 'handle');
      }
      await tx
        .update(collections)
        .set({ ...readCollectionColumns(parsed), handle, updatedAt: new Date() })
        .where(eq(collections.id, collectionId));
      await syncCollectionContents(tx, storeId, collectionId, parsed);
      return requireCollectionDetails(tx, collectionId);
    }),
  );
}

/**
 * Reads a collection with its image and products.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @param collectionId - The collection.
 * @returns The details.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findStoreCollection(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  collectionId: string,
): Promise<CollectionDetails> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) =>
    requireCollectionDetails(tx, collectionId),
  );
}

/**
 * Lists a store's collections, newest first, each with its image and product count.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @returns Up to 250 collections.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function listCollections(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<CollectionListItem[]> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, async (tx) => {
    const rows = await tx
      .select()
      .from(collections)
      .orderBy(desc(collections.createdAt), desc(collections.id))
      .limit(COLLECTION_LIST_LIMIT);
    const manualIds = rows.filter((row) => row.kind === 'manual').map((row) => row.id);
    const [images, manualCounts, automatedCounts] = await Promise.all([
      readCollectionImages(tx, rows),
      manualIds.length === 0
        ? []
        : tx
            .select({ id: collectionProducts.collectionId, total: count() })
            .from(collectionProducts)
            .where(inArray(collectionProducts.collectionId, manualIds))
            .groupBy(collectionProducts.collectionId),
      Promise.all(
        rows
          .filter((row) => row.kind === 'automated')
          .map(async (row) => {
            const [counted] = await tx
              .select({ total: count() })
              .from(products)
              .where(buildCollectionFilter(row.match, row.conditions));
            return { id: row.id, total: counted?.total ?? 0 };
          }),
      ),
    ]);
    const counts = new Map(
      [...manualCounts, ...automatedCounts].map((counted) => [counted.id, counted.total]),
    );
    return rows.map((collection) => ({
      collection,
      image: collection.imageMediaId ? (images.get(collection.imageMediaId) ?? null) : null,
      productCount: counts.get(collection.id) ?? 0,
    }));
  });
}

/**
 * Shows which products conditions would select, before the collection is saved.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @param rules - Match, conditions (at least one) and order.
 * @param limit - How many products to return (1 to 50).
 * @returns The first products and how many match in all.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listMatchingProducts(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  rules: CollectionRulesInput,
  limit: number,
): Promise<CollectionPreview> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'view');
  const parsed = parseCatalogInput(COLLECTION_RULES_INPUT, rules);
  if (parsed.conditions.length === 0) throw new CatalogError('VALIDATION', 'conditions');
  const sortOrder = parsed.sortOrder === 'manual' ? 'created_desc' : parsed.sortOrder;
  return runInTenantContext(client, scope.context, (tx) =>
    readCollectionProducts(tx, {
      membership: { kind: 'automated', ...parsed, sortOrder },
      sortOrder,
      limit: Math.min(Math.max(Math.trunc(limit), 1), 50),
    }),
  );
}

/**
 * Deletes collections (never their products), and tells which images they released, so the
 * caller can have unused images cleaned up (P2-09).
 *
 * @param client - The database client.
 * @param userId - Who deletes them (needs products: edit).
 * @param storeId - The store.
 * @param collectionIds - The collections (up to 250); ids not in the store are ignored.
 * @returns How many were deleted, and their images.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 * @see listUsedMediaIds - which released images something still uses.
 */
export async function deleteCollections(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  collectionIds: readonly string[],
): Promise<CatalogDeletion> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const ids = parseCatalogInput(PRODUCT_IDS, collectionIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const deleted = await tx.delete(collections).where(inArray(collections.id, ids)).returning({
      id: collections.id,
      title: collections.title,
      imageMediaId: collections.imageMediaId,
    });
    return {
      deleted: deleted.length,
      titles: deleted.map((row) => row.title),
      releasedMediaIds: [
        ...new Set(deleted.flatMap((row) => (row.imageMediaId ? [row.imageMediaId] : []))),
      ],
    };
  });
}

/**
 * Shows or hides collections on the online store in one go.
 *
 * @param client - The database client.
 * @param userId - Who changes them (needs products: edit).
 * @param storeId - The store.
 * @param collectionIds - The collections (up to 250); ids not in the store are ignored.
 * @param published - Shown or hidden.
 * @returns How many changed.
 * @throws CatalogError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION`.
 */
export async function setCollectionsPublished(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  collectionIds: readonly string[],
  published: boolean,
): Promise<number> {
  const scope = await requireCatalogAccess(client, userId, storeId, 'edit');
  const ids = parseCatalogInput(PRODUCT_IDS, collectionIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const changed = await tx
      .update(collections)
      .set({ published, updatedAt: new Date() })
      .where(and(inArray(collections.id, ids), sql`${collections.published} <> ${published}`))
      .returning({ id: collections.id });
    return changed.length;
  });
}

/**
 * Builds the SQL test on `products` for "is in this collection", for other modules' filters
 * (the inventory screen's collection filter, P2-08). A collection not in the store holds none.
 *
 * @param tx - The store's transaction.
 * @param collectionId - The collection.
 * @returns The test: picked products for a manual collection, its conditions otherwise.
 * @see buildCollectionFilter - an automated collection's conditions.
 */
export async function buildCollectionMembershipFilter(
  tx: TenantTransaction,
  collectionId: string,
): Promise<SQL> {
  const [collection] = z.uuid().safeParse(collectionId).success
    ? await tx.select().from(collections).where(eq(collections.id, collectionId))
    : [];
  if (!collection) return sql`false`;
  if (collection.kind === 'automated') {
    return buildCollectionFilter(collection.match, collection.conditions);
  }
  return inArray(
    products.id,
    tx
      .select({ id: collectionProducts.productId })
      .from(collectionProducts)
      .where(eq(collectionProducts.collectionId, collectionId)),
  );
}
