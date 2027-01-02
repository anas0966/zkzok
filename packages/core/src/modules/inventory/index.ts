/**
 * Public entry of the inventory module (P2-07): the account's locations and their links to
 * stores, quantities per (location, store, variant) changed by difference, the history, and
 * transfers. The pure rules also have a dependency-free entry for the browser:
 * `@zkzok/core/inventory/rules`.
 * @module inventory
 */
export * from './rules.ts';
export {
  inventoryLevels,
  inventoryMovements,
  inventoryTransferLines,
  inventoryTransfers,
  locations,
  locationStores,
  storeInventorySettings,
} from './schema.ts';
export {
  InventoryError,
  type InventoryErrorCode,
  type InventoryLevel,
  type InventoryMovement,
  type InventoryTransfer,
  type Location,
  type LocationStore,
  type StoreInventorySettings,
} from './access.ts';
export type {
  AdjustmentInput,
  CountInput,
  LocationInput,
  LocationLinkInput,
  StoreInventorySettingsInput,
  TransferInput,
} from './inputs.ts';
export { registerInventoryGraphql } from './graphql.ts';
export {
  applyInventoryAdjustment,
  applyInventoryCount,
  buildVariantStockSum,
  listInventoryMovements,
  readStoreStock,
  type MovementRow,
  type StoreStockRow,
} from './levels.ts';
export {
  createLocation,
  createStoreLocation,
  findLocation,
  findStoreInventorySettings,
  linkStoreLocation,
  countStoreLocations,
  listLocations,
  listStoreLocations,
  readStockLocationAddress,
  sortStoreLocations,
  saveStoreInventorySettings,
  setLocationArchived,
  removeStoreLocation,
  updateLocation,
  updateStoreLocation,
  type LocationStoreShare,
  type LocationSummary,
  type StockLocationAddress,
  type StoreLocation,
} from './locations.ts';
export {
  cancelTransfer,
  createTransfer,
  findTransfer,
  listTransferStock,
  listTransfers,
  markTransferReceived,
  sendTransfer,
  type TransferDetails,
  type TransferLine,
  type TransferStockRow,
} from './transfers.ts';
export {
  connectInventoryToCatalog,
  listLocationStock,
  listProductStock,
  countStoreLowStock,
  listStoreStock,
  listStoreStockLocations,
  type InventoryStockRow,
  type LocationSkuStock,
  type LocationStock,
  type ProductStock,
  type SkuStoreStock,
  type StoreLowStock,
  type StoreStockLocation,
  type StoreStockPage,
  type StoreStockQuery,
  type VariantStock,
} from './stock.ts';
export { releaseOrderStock, reserveOrderStock, type StockReservation } from './reservations.ts';
// An order's shipment takes its units off a location's stock (P4-07).
export { applyOnHandChange, type LevelKey } from './levels.ts';
export {
  listStockLocationIds,
  readVariantsOnHandByLocation,
  type LocationOnHand,
} from './locations.ts';
