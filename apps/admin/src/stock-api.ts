/**
 * GraphQL operations of a store's stock (P2-08): the inventory screen (16), products' stock
 * (15, 18), a location's stock by store and SKU (11), adjustments and the history. Typed from
 * the API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

/**
 * Builds a query key of the inventory screens; every key starts with `['inventory', id]`,
 * so one invalidation refreshes them together.
 *
 * @param scopeId - The account (warehouses, transfers) or store (its locations).
 * @param parts - What is cached.
 * @returns The key.
 */
export function buildInventoryQueryKey(scopeId: string, ...parts: readonly unknown[]): unknown[] {
  return ['inventory', scopeId, ...parts];
}

const STORE_STOCK_LOCATIONS = parseGraphql(`
  query StoreStockLocations($storeId: ID!) {
    storeStockLocations(storeId: $storeId) {
      onHand skuCount
      location { locationId name kind shared otherStoreIds }
    }
  }
`);

/** A card of the inventory screen. */
export type StockLocationRecord = ResultOf<
  typeof STORE_STOCK_LOCATIONS
>['storeStockLocations'][number];

const STORE_STOCK = parseGraphql(`
  query StoreStock($storeId: ID!, $filter: StoreStockFilterInput!, $limit: Int, $offset: Int) {
    storeStock(storeId: $storeId, filter: $filter, limit: $limit, offset: $offset) {
      total
      rows {
        onHand reserved incoming available status
        variant { id productId productTitle optionValues sku lowStockThreshold }
      }
    }
  }
`);

/** What the inventory screen filters by. */
export type StoreStockFilter = VariablesOf<typeof STORE_STOCK>['filter'];

/** A page of the inventory screen. */
export type StoreStockPageRecord = ResultOf<typeof STORE_STOCK>['storeStock'];

/** A row of the inventory screen. */
export type StockRowRecord = StoreStockPageRecord['rows'][number];

const PRODUCT_STOCK = parseGraphql(`
  query ProductStock($storeId: ID!, $productIds: [ID!]!) {
    productStock(storeId: $storeId, productIds: $productIds) {
      productId tracked available locationCount status
      variants { variantId status available levels { locationId available } }
    }
  }
`);

/** A product's stock (screens 15 and 18). */
export type ProductStockRecord = ResultOf<typeof PRODUCT_STOCK>['productStock'][number];

const LOCATION_STOCK = parseGraphql(`
  query LocationStock($accountId: ID!, $locationId: ID!) {
    locationStock(accountId: $accountId, locationId: $locationId) {
      stores { storeId lowStockCount }
      skus { sku productTitle optionValues stores { storeId onHand available status } }
    }
  }
`);

/** A location's stock by store and SKU (screen 11). */
export type LocationStockRecord = ResultOf<typeof LOCATION_STOCK>['locationStock'];

const ADJUST_INVENTORY = parseGraphql(`
  mutation AdjustInventory($storeId: ID!, $input: InventoryAdjustmentInput!) {
    adjustInventory(storeId: $storeId, input: $input) { onHand available }
  }
`);

/** What the adjustment popover saves. */
export type AdjustmentInput = VariablesOf<typeof ADJUST_INVENTORY>['input'];

const INVENTORY_MOVEMENTS = parseGraphql(`
  query InventoryMovements($storeId: ID!, $locationId: ID) {
    inventoryMovements(storeId: $storeId, locationId: $locationId, limit: 100) {
      id delta onHandAfter reason note occurredAt
      variant { productTitle optionValues sku }
    }
  }
`);

/** A row of the history. */
export type MovementRecord = ResultOf<typeof INVENTORY_MOVEMENTS>['inventoryMovements'][number];

/**
 * Reads the locations a store holds stock in, with its units (screen 16's cards).
 *
 * @param storeId - The store.
 * @returns Its locations, in priority order.
 */
export async function fetchStockLocationList(
  storeId: string,
): Promise<readonly StockLocationRecord[]> {
  return (await requestGraphql(STORE_STOCK_LOCATIONS, { storeId })).storeStockLocations;
}

/**
 * Reads a page of the store's tracked variants at one location (screen 16).
 *
 * @param storeId - The store.
 * @param filter - The location, search, status, collection, and low-only.
 * @param page - The rows to skip and how many to read.
 * @param page.offset - The rows to skip.
 * @param page.limit - How many to read.
 * @returns The page and the total.
 */
export async function fetchStoreStockPage(
  storeId: string,
  filter: StoreStockFilter,
  page: { readonly offset: number; readonly limit: number },
): Promise<StoreStockPageRecord> {
  return (await requestGraphql(STORE_STOCK, { storeId, filter, ...page })).storeStock;
}

/** Rows per request when exporting, the API's largest page. */
const EXPORT_PAGE_SIZE = 200;
/** The most rows an export reads (50 requests). */
const EXPORT_MAX_ROWS = 10_000;

/**
 * Reads every row of the store's stock that matches a filter, page by page, for the
 * export of screen 16.
 *
 * @param storeId - The store.
 * @param filter - The location and the filters shown.
 * @returns The rows, up to 10,000.
 * @see fetchStoreStockPage - each page.
 */
export async function fetchAllStoreStock(
  storeId: string,
  filter: StoreStockFilter,
): Promise<StockRowRecord[]> {
  const rows: StockRowRecord[] = [];
  for (let offset = 0; offset < EXPORT_MAX_ROWS; offset += EXPORT_PAGE_SIZE) {
    const page = await fetchStoreStockPage(storeId, filter, { offset, limit: EXPORT_PAGE_SIZE });
    rows.push(...page.rows);
    if (page.rows.length < EXPORT_PAGE_SIZE || rows.length >= page.total) break;
  }
  return rows;
}

/**
 * Reads products' stock (screens 15 and 18).
 *
 * @param storeId - The store.
 * @param productIds - The products (up to 250).
 * @returns One entry per product found.
 */
export async function fetchProductStockList(
  storeId: string,
  productIds: readonly string[],
): Promise<readonly ProductStockRecord[]> {
  if (productIds.length === 0) return [];
  return (await requestGraphql(PRODUCT_STOCK, { storeId, productIds: [...productIds] }))
    .productStock;
}

/**
 * Reads a location's stock by store and SKU (screen 11).
 *
 * @param accountId - The account.
 * @param locationId - The location.
 * @returns The low-stock counts and the SKUs.
 */
export async function fetchLocationStock(
  accountId: string,
  locationId: string,
): Promise<LocationStockRecord> {
  return (await requestGraphql(LOCATION_STOCK, { accountId, locationId })).locationStock;
}

/**
 * Changes a quantity by difference, with a reason (screen 16's popover).
 *
 * @param storeId - The store.
 * @param input - The location, variant, difference, reason and note.
 * @returns The level after.
 */
export async function submitInventoryAdjustment(
  storeId: string,
  input: AdjustmentInput,
): Promise<{ readonly onHand: number; readonly available: number }> {
  return (await requestGraphql(ADJUST_INVENTORY, { storeId, input })).adjustInventory;
}

/**
 * Reads a location's latest history (screen 16's History).
 *
 * @param storeId - The store.
 * @param locationId - The location.
 * @returns The latest 100 changes, newest first.
 */
export async function fetchMovementList(
  storeId: string,
  locationId: string,
): Promise<readonly MovementRecord[]> {
  return (await requestGraphql(INVENTORY_MOVEMENTS, { storeId, locationId })).inventoryMovements;
}
