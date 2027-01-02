/**
 * A store's stock as its screens read it (P2-08): the inventory screen's location cards and
 * rows (16), and each product's stock for the products list (15) and the editor's variants
 * (18). Variants come from catalog services; quantities from this module's levels.
 * @module inventory
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, count, eq, gt, inArray, sum } from 'drizzle-orm';
import { z } from 'zod';
import {
  listStoreVariants,
  registerProductStockSource,
  type VariantSummary,
} from '../catalog/index.ts';
import {
  InventoryError,
  parseInventoryInput,
  requireStoreInventoryAccess,
  requireWarehouseReach,
  type InventoryLevel,
} from './access.ts';
import { buildVariantStockSum, readStoreStock } from './levels.ts';
import {
  listStockLocationIds,
  readStoreLocations,
  requireLocationSummary,
  type StoreLocation,
} from './locations.ts';
import {
  INVENTORY_LIMITS,
  calculateAvailable,
  calculateStockStatus,
  type StockStatus,
} from './rules.ts';
import { inventoryLevels } from './schema.ts';

/** A card of the inventory screen: a location the store holds stock in, with its units. */
export interface StoreStockLocation extends StoreLocation {
  /** This store's units on hand there. */
  readonly onHand: number;
  /** This store's variants with stock there. */
  readonly skuCount: number;
}

/** A row of the inventory screen: a tracked variant's quantities at one location. */
export interface InventoryStockRow {
  readonly variant: VariantSummary;
  readonly onHand: number;
  readonly reserved: number;
  readonly incoming: number;
  readonly available: number;
  readonly status: StockStatus;
}

/** A page of the inventory screen. */
export interface StoreStockPage {
  readonly total: number;
  readonly rows: InventoryStockRow[];
}

/** One variant's available units at each location that holds any for the store. */
export interface VariantStock {
  readonly variantId: string;
  readonly status: StockStatus;
  readonly available: number;
  readonly levels: { readonly locationId: string; readonly available: number }[];
}

/** A product's stock (screens 15 and 18). */
export interface ProductStock {
  readonly productId: string;
  /** Whether any of its variants is counted. */
  readonly tracked: boolean;
  /** Units available across its counted variants and the store's locations. */
  readonly available: number;
  /** Locations holding some of it. */
  readonly locationCount: number;
  /** `low` when a counted variant is low; `out` when nothing is available. */
  readonly status: StockStatus;
  readonly variants: VariantStock[];
}

/** One store's quantities of a SKU at a location (screen 11, by SKU). */
export interface SkuStoreStock {
  readonly storeId: string;
  readonly onHand: number;
  readonly available: number;
  readonly status: StockStatus;
}

/** A SKU at a location, across the stores in reach (variants without SKU stand alone). */
export interface LocationSkuStock {
  readonly sku: string | null;
  readonly productTitle: string;
  readonly optionValues: string[];
  readonly stores: SkuStoreStock[];
}

/** A location's stock by store and by SKU (screen 11). */
export interface LocationStock {
  /** Per store in reach: how many of its variants there are low or out. */
  readonly stores: { readonly storeId: string; readonly lowStockCount: number }[];
  readonly skus: LocationSkuStock[];
}

/** What the inventory screen asks for. */
const STORE_STOCK_QUERY = z.object({
  locationId: z.uuid(),
  search: z.string().trim().max(INVENTORY_LIMITS.nameLength).optional(),
  status: z.enum(['out', 'low', 'in']).optional(),
  /** Only low or out of stock. */
  lowOnly: z.boolean().default(false),
  collectionId: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});
export type StoreStockQuery = z.input<typeof STORE_STOCK_QUERY>;

/**
 * Lists the locations a store holds stock in, with its units there (screen 16's cards).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view in the store).
 * @param storeId - The store.
 * @returns Its locations that are not archived, in priority order.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`.
 * @see listStoreLocations - the same links for settings (screen 44).
 */
export async function listStoreStockLocations(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreStockLocation[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'products', 'view');
  return runInTenantContext(client, scope.context, async (tx) => {
    const linked = (await readStoreLocations(tx, storeId)).filter(
      (row) => row.location.archivedAt === null,
    );
    const totals = await tx
      .select({
        locationId: inventoryLevels.locationId,
        onHand: sum(inventoryLevels.onHand).mapWith(Number),
        skuCount: count(),
      })
      .from(inventoryLevels)
      .where(and(eq(inventoryLevels.storeId, storeId), gt(inventoryLevels.onHand, 0)))
      .groupBy(inventoryLevels.locationId);
    return linked.map((row) => {
      const total = totals.find((entry) => entry.locationId === row.location.id);
      return { ...row, onHand: total?.onHand ?? 0, skuCount: total?.skuCount ?? 0 };
    });
  });
}

/**
 * Lists a store's tracked variants with their quantities at one of its locations (screen 16):
 * searched by title or SKU, filtered by stock status or collection, a page at a time.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view in the store).
 * @param storeId - The store.
 * @param query - The location, search, status, collection and page.
 * @returns The page and how many rows match in all.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION` (`locationId` not the store's).
 * @see listStoreVariants - the variants, from catalog.
 */
export async function listStoreStock(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  query: StoreStockQuery,
): Promise<StoreStockPage> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'products', 'view');
  const parsed = parseInventoryInput(STORE_STOCK_QUERY, query);
  return runInTenantContext(client, scope.context, async (tx) => {
    if (!(await listStockLocationIds(tx, storeId, [parsed.locationId])).has(parsed.locationId)) {
      throw new InventoryError('VALIDATION', 'locationId');
    }
    const [variants, levels] = await Promise.all([
      listStoreVariants(tx, {
        ...(parsed.search ? { search: parsed.search } : {}),
        ...(parsed.collectionId ? { collectionId: parsed.collectionId } : {}),
        trackedOnly: true,
      }),
      tx
        .select()
        .from(inventoryLevels)
        .where(
          and(
            eq(inventoryLevels.storeId, storeId),
            eq(inventoryLevels.locationId, parsed.locationId),
          ),
        ),
    ]);
    const byVariant = new Map(levels.map((level) => [level.variantId, level]));
    const rows = variants
      .map((variant) => readStockRow(variant, byVariant.get(variant.id)))
      .filter(
        (row) =>
          (!parsed.status || row.status === parsed.status) &&
          (!parsed.lowOnly || row.status === 'low' || row.status === 'out'),
      );
    return { total: rows.length, rows: rows.slice(parsed.offset, parsed.offset + parsed.limit) };
  });
}

/**
 * Turns a variant and its level at a location (none yet means zero) into a screen 16 row.
 *
 * @param variant - The variant.
 * @param level - Its level there, if any.
 * @returns The row.
 */
function readStockRow(
  variant: VariantSummary,
  level: InventoryLevel | undefined,
): InventoryStockRow {
  const quantities = {
    onHand: level?.onHand ?? 0,
    reserved: level?.reserved ?? 0,
    incoming: level?.incoming ?? 0,
  };
  const available = calculateAvailable(quantities);
  return { variant, ...quantities, available, status: calculateStockStatus(available, variant) };
}

/**
 * Reads products' stock: each variant's available units per location, and per product the
 * total, how many locations hold it, and whether it is low (screens 15 and 18).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view in the store).
 * @param storeId - The store.
 * @param productIds - The products (up to 250); others' are not seen.
 * @returns One entry per product found, in the order asked.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`.
 */
export async function listProductStock(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  productIds: readonly string[],
): Promise<ProductStock[]> {
  const scope = await requireStoreInventoryAccess(client, userId, storeId, 'products', 'view');
  const ids = parseInventoryInput(z.array(z.uuid()).max(250), productIds);
  return runInTenantContext(client, scope.context, async (tx) => {
    const variants = await listStoreVariants(tx, { productIds: ids });
    const levels =
      variants.length === 0
        ? []
        : await tx
            .select()
            .from(inventoryLevels)
            .where(
              and(
                eq(inventoryLevels.storeId, storeId),
                inArray(
                  inventoryLevels.variantId,
                  variants.map((variant) => variant.id),
                ),
              ),
            );
    return ids.flatMap((productId) => {
      const own = variants.filter((variant) => variant.productId === productId);
      if (own.length === 0) return [];
      return [sumProductStock(productId, own, levels)];
    });
  });
}

/**
 * Sums one product's stock from its variants and their levels.
 *
 * @param productId - The product.
 * @param variants - Its variants.
 * @param levels - Levels that may include its variants'.
 * @returns The product's stock.
 */
function sumProductStock(
  productId: string,
  variants: readonly VariantSummary[],
  levels: readonly InventoryLevel[],
): ProductStock {
  const stocks = variants.map((variant): VariantStock => {
    const own = levels.filter((level) => level.variantId === variant.id);
    const perLocation = own.map((level) => ({
      locationId: level.locationId,
      available: calculateAvailable(level),
    }));
    const available = perLocation.reduce((total, level) => total + level.available, 0);
    return {
      variantId: variant.id,
      status: calculateStockStatus(available, variant),
      available,
      levels: perLocation,
    };
  });
  const counted = stocks.filter((stock) => stock.status !== 'untracked');
  const available = counted.reduce((total, stock) => total + stock.available, 0);
  const holding = new Set(
    counted.flatMap((stock) =>
      stock.levels.filter((level) => level.available > 0).map((level) => level.locationId),
    ),
  );
  const status: StockStatus =
    counted.length === 0
      ? 'untracked'
      : available === 0
        ? 'out'
        : counted.some((stock) => stock.status === 'low')
          ? 'low'
          : 'in';
  return {
    productId,
    tracked: counted.length > 0,
    available,
    locationCount: holding.size,
    status,
    variants: stocks,
  };
}

/**
 * Reads a location's stock per store in reach: low-stock counts, and each SKU with every
 * store's quantities, grouped across stores by SKU (screen 11). Each store is read in its own
 * context, so only its variants are seen.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs warehouses: view in at least one store).
 * @param accountId - The account.
 * @param locationId - The location.
 * @returns The location's stock, SKUs by product title.
 * @throws InventoryError `NOT_FOUND`.
 * @see readStoreStock - each store's levels with their variants.
 */
export async function listLocationStock(
  client: DatabaseClient,
  userId: string,
  accountId: string,
  locationId: string,
): Promise<LocationStock> {
  const reach = await requireWarehouseReach(client, userId, accountId, 'view');
  const summary = await runInTenantContext(client, reach.context, (tx) =>
    requireLocationSummary(tx, reach, locationId),
  );
  const perStore = await Promise.all(
    summary.stores.map(async ({ link }) => ({
      storeId: link.storeId,
      rows: await runInTenantContext(client, { ...reach.context, storeId: link.storeId }, (tx) =>
        readStoreStock(tx, link.storeId, { locationIds: [locationId] }),
      ),
    })),
  );
  const skus = new Map<string, LocationSkuStock & { stores: SkuStoreStock[] }>();
  const stores = perStore.map(({ storeId, rows }) => {
    let lowStockCount = 0;
    for (const { level, variant } of rows) {
      const available = calculateAvailable(level);
      const status = calculateStockStatus(available, variant);
      if (status === 'low' || status === 'out') lowStockCount += 1;
      const key = variant.sku === null ? `variant:${variant.id}` : `sku:${variant.sku}`;
      const entry = skus.get(key) ?? {
        sku: variant.sku,
        productTitle: variant.productTitle,
        optionValues: variant.optionValues,
        stores: [],
      };
      entry.stores.push({ storeId, onHand: level.onHand, available, status });
      skus.set(key, entry);
    }
    return { storeId, lowStockCount };
  });
  return {
    stores,
    skus: [...skus.values()].sort(
      (a, b) =>
        a.productTitle.localeCompare(b.productTitle) || (a.sku ?? '').localeCompare(b.sku ?? ''),
    ),
  };
}

/**
 * Connects inventory to catalog at start-up: registers how a product's stock is summed, for
 * `inventory_stock` collection conditions.
 *
 * @returns Nothing.
 * @see registerProductStockSource - the catalog side.
 * @see buildVariantStockSum - the sum.
 */
export function connectInventoryToCatalog(): void {
  registerProductStockSource(buildVariantStockSum);
}

/** How much of a store's stock is low or out, and where most of it is (screen 213, P6-03). */
export interface StoreLowStock {
  /** Tracked variants low or out, counted at each of the store's locations. */
  readonly count: number;
  /** The location with the most, or `null` when none is low. */
  readonly locationName: string | null;
}

/**
 * Counts the store's low or out-of-stock variants across its locations, as screen 16's
 * "low only" filter counts them at each (products: view).
 *
 * @param client - The database client.
 * @param userId - Who asks.
 * @param storeId - The store.
 * @returns The count and the location with the most.
 * @throws InventoryError `NOT_FOUND`, `FORBIDDEN`.
 * @see listStoreStockLocations - the store's locations.
 * @see listStoreStock - each location's low rows.
 */
export async function countStoreLowStock(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<StoreLowStock> {
  const locations = await listStoreStockLocations(client, userId, storeId);
  const counts = await Promise.all(
    locations.map(async (row) => ({
      name: row.location.name,
      low: (
        await listStoreStock(client, userId, storeId, {
          locationId: row.location.id,
          lowOnly: true,
          limit: 1,
        })
      ).total,
    })),
  );
  const most = counts.reduce<(typeof counts)[number] | null>(
    (best, entry) => (entry.low > (best?.low ?? 0) ? entry : best),
    null,
  );
  return {
    count: counts.reduce((sum, entry) => sum + entry.low, 0),
    locationName: most?.name ?? null,
  };
}
