/**
 * GraphQL operations of the inventory screens (11, 44, 87, 88), typed from the API's schema
 * (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

/** A location with its totals for the stores in the person's reach. */
const LOCATION_FIELDS = parseGraphql(`
  fragment LocationFields on Location {
    id name kind shared operatorName addressLine city country phone capacityUnits
    capacityPercent archived skuCount onHand incoming
    stores { storeId priority fulfilsOnline pickup enabled skuCount onHand reserved available incoming }
  }
`);

/** A location as the warehouse screens show it. */
export type LocationRecord = ResultOf<typeof LOCATION_FIELDS>;

/** A location as one store uses it (screen 44). */
const STORE_LOCATION_FIELDS = parseGraphql(`
  fragment StoreLocationFields on StoreLocation {
    locationId name kind shared operatorName city country archived priority fulfilsOnline
    pickup enabled otherStoreIds
  }
`);

/** A store's location row. */
export type StoreLocationRecord = ResultOf<typeof STORE_LOCATION_FIELDS>;

/** A transfer with its lines. */
const TRANSFER_FIELDS = parseGraphql(`
  fragment TransferFields on InventoryTransfer {
    id number fromLocationId toLocationId fromStoreId toStoreId status reason note carrier
    trackingNumber expectedOn units createdAt sentAt receivedAt
    lines { position quantity fromVariantId variant { productTitle optionValues sku } }
  }
`);

/** A transfer as the screens show it. */
export type TransferRecord = ResultOf<typeof TRANSFER_FIELDS>;

const LOCATIONS = parseGraphql(
  `query Locations($accountId: ID!) { locations(accountId: $accountId) { ...LocationFields } }`,
  [LOCATION_FIELDS],
);

const LOCATION = parseGraphql(
  `query Location($accountId: ID!, $id: ID!) { location(accountId: $accountId, id: $id) { ...LocationFields } }`,
  [LOCATION_FIELDS],
);

const CREATE_LOCATION = parseGraphql(
  `mutation CreateLocation($accountId: ID!, $input: LocationInput!) {
    createLocation(accountId: $accountId, input: $input) { ...LocationFields }
  }`,
  [LOCATION_FIELDS],
);

/** What the location dialog saves. */
export type LocationInput = VariablesOf<typeof CREATE_LOCATION>['input'];

const UPDATE_LOCATION = parseGraphql(
  `mutation UpdateLocation($accountId: ID!, $id: ID!, $input: LocationInput!) {
    updateLocation(accountId: $accountId, id: $id, input: $input) { ...LocationFields }
  }`,
  [LOCATION_FIELDS],
);

const SET_LOCATION_ARCHIVED = parseGraphql(
  `mutation SetLocationArchived($accountId: ID!, $id: ID!, $archived: Boolean!) {
    setLocationArchived(accountId: $accountId, id: $id, archived: $archived) { ...LocationFields }
  }`,
  [LOCATION_FIELDS],
);

const TRANSFERS = parseGraphql(
  `query Transfers($accountId: ID!) { transfers(accountId: $accountId) { ...TransferFields } }`,
  [TRANSFER_FIELDS],
);

const TRANSFER_STOCK = parseGraphql(`
  query TransferStock($accountId: ID!, $route: TransferRouteInput!) {
    transferStock(accountId: $accountId, route: $route) {
      toVariantId atSource atDestination variant { id productTitle optionValues sku }
    }
  }
`);

/** The route of a transfer. */
export type TransferRoute = VariablesOf<typeof TRANSFER_STOCK>['route'];

/** A row of the transfer form's items. */
export type TransferStockRecord = ResultOf<typeof TRANSFER_STOCK>['transferStock'][number];

const CREATE_TRANSFER = parseGraphql(
  `mutation CreateTransfer($accountId: ID!, $input: InventoryTransferInput!, $send: Boolean!) {
    createTransfer(accountId: $accountId, input: $input, send: $send) { ...TransferFields }
  }`,
  [TRANSFER_FIELDS],
);

/** What the transfer form saves. */
export type TransferInput = VariablesOf<typeof CREATE_TRANSFER>['input'];

const SEND_TRANSFER = parseGraphql(
  `mutation SendTransfer($accountId: ID!, $id: ID!) { sendTransfer(accountId: $accountId, id: $id) { ...TransferFields } }`,
  [TRANSFER_FIELDS],
);

const RECEIVE_TRANSFER = parseGraphql(
  `mutation ReceiveTransfer($accountId: ID!, $id: ID!) { receiveTransfer(accountId: $accountId, id: $id) { ...TransferFields } }`,
  [TRANSFER_FIELDS],
);

const CANCEL_TRANSFER = parseGraphql(
  `mutation CancelTransfer($accountId: ID!, $id: ID!) { cancelTransfer(accountId: $accountId, id: $id) { ...TransferFields } }`,
  [TRANSFER_FIELDS],
);

const STORE_LOCATIONS = parseGraphql(
  `query StoreLocations($storeId: ID!) {
    storeLocations(storeId: $storeId) { ...StoreLocationFields }
    storeInventorySettings(storeId: $storeId) { fulfilmentRule protectOtherStores }
  }`,
  [STORE_LOCATION_FIELDS],
);

/** A store's locations and its inventory settings (screen 44). */
export type StoreLocationsRecord = ResultOf<typeof STORE_LOCATIONS>;

const LINK_STORE_LOCATION = parseGraphql(
  `mutation LinkStoreLocation($storeId: ID!, $locationId: ID!) {
    linkStoreLocation(storeId: $storeId, locationId: $locationId) { ...StoreLocationFields }
  }`,
  [STORE_LOCATION_FIELDS],
);

const CREATE_STORE_LOCATION = parseGraphql(
  `mutation CreateStoreLocation($storeId: ID!, $input: LocationInput!) {
    createStoreLocation(storeId: $storeId, input: $input) { ...StoreLocationFields }
  }`,
  [STORE_LOCATION_FIELDS],
);

const UPDATE_STORE_LOCATION = parseGraphql(
  `mutation UpdateStoreLocation($storeId: ID!, $locationId: ID!, $input: LocationLinkInput!) {
    updateStoreLocation(storeId: $storeId, locationId: $locationId, input: $input) { ...StoreLocationFields }
  }`,
  [STORE_LOCATION_FIELDS],
);

/** A store's settings for one location. */
export type LocationLinkInput = VariablesOf<typeof UPDATE_STORE_LOCATION>['input'];

const REORDER_STORE_LOCATIONS = parseGraphql(
  `mutation ReorderStoreLocations($storeId: ID!, $locationIds: [ID!]!) {
    reorderStoreLocations(storeId: $storeId, locationIds: $locationIds) { ...StoreLocationFields }
  }`,
  [STORE_LOCATION_FIELDS],
);

const UNLINK_STORE_LOCATION = parseGraphql(
  `mutation UnlinkStoreLocation($storeId: ID!, $locationId: ID!) {
    unlinkStoreLocation(storeId: $storeId, locationId: $locationId) { ...StoreLocationFields }
  }`,
  [STORE_LOCATION_FIELDS],
);

const SAVE_INVENTORY_SETTINGS = parseGraphql(`
  mutation SaveStoreInventorySettings($storeId: ID!, $input: StoreInventorySettingsInput!) {
    saveStoreInventorySettings(storeId: $storeId, input: $input) { fulfilmentRule protectOtherStores }
  }
`);

/** A store's inventory settings as saved. */
export type InventorySettingsInput = VariablesOf<typeof SAVE_INVENTORY_SETTINGS>['input'];

/**
 * Reads the account's locations (screen 11).
 *
 * @param accountId - The account.
 * @returns The locations, by name.
 */
export async function fetchLocationList(accountId: string): Promise<readonly LocationRecord[]> {
  return (await requestGraphql(LOCATIONS, { accountId })).locations;
}

/**
 * Reads one location (screen 87).
 *
 * @param accountId - The account.
 * @param id - The location.
 * @returns The location.
 */
export async function fetchLocationRecord(accountId: string, id: string): Promise<LocationRecord> {
  return (await requestGraphql(LOCATION, { accountId, id })).location;
}

/**
 * Saves a shared location: creates it without an id, else saves it.
 *
 * @param accountId - The account.
 * @param id - The location, or `null` for a new one.
 * @param input - Its details.
 * @returns The saved location.
 */
export async function saveLocationRecord(
  accountId: string,
  id: string | null,
  input: LocationInput,
): Promise<LocationRecord> {
  return id
    ? (await requestGraphql(UPDATE_LOCATION, { accountId, id, input })).updateLocation
    : (await requestGraphql(CREATE_LOCATION, { accountId, input })).createLocation;
}

/**
 * Archives a location or brings it back.
 *
 * @param accountId - The account.
 * @param id - The location.
 * @param archived - Archive, or bring back.
 * @returns The location.
 */
export async function updateLocationArchived(
  accountId: string,
  id: string,
  archived: boolean,
): Promise<LocationRecord> {
  return (await requestGraphql(SET_LOCATION_ARCHIVED, { accountId, id, archived }))
    .setLocationArchived;
}

/**
 * Reads the account's transfers, newest first.
 *
 * @param accountId - The account.
 * @returns The transfers.
 */
export async function fetchTransferList(accountId: string): Promise<readonly TransferRecord[]> {
  return (await requestGraphql(TRANSFERS, { accountId })).transfers;
}

/**
 * Reads what can move on a route, with what the destination holds (screen 88).
 *
 * @param accountId - The account.
 * @param route - From and to location, and the stores.
 * @returns The rows.
 */
export async function fetchTransferStockRows(
  accountId: string,
  route: TransferRoute,
): Promise<readonly TransferStockRecord[]> {
  return (await requestGraphql(TRANSFER_STOCK, { accountId, route })).transferStock;
}

/**
 * Creates a transfer: a draft, or sent at once.
 *
 * @param accountId - The account.
 * @param input - Route, reason, shipping and lines.
 * @param send - Send it now.
 * @returns The transfer.
 */
export async function submitTransfer(
  accountId: string,
  input: TransferInput,
  send: boolean,
): Promise<TransferRecord> {
  return (await requestGraphql(CREATE_TRANSFER, { accountId, input, send })).createTransfer;
}

/**
 * Moves a transfer on: sends a draft, receives one in transit, or cancels it.
 *
 * @param accountId - The account.
 * @param id - The transfer.
 * @param action - What to do.
 * @returns The transfer.
 */
export async function updateTransferState(
  accountId: string,
  id: string,
  action: 'send' | 'receive' | 'cancel',
): Promise<TransferRecord> {
  if (action === 'send')
    return (await requestGraphql(SEND_TRANSFER, { accountId, id })).sendTransfer;
  if (action === 'receive') {
    return (await requestGraphql(RECEIVE_TRANSFER, { accountId, id })).receiveTransfer;
  }
  return (await requestGraphql(CANCEL_TRANSFER, { accountId, id })).cancelTransfer;
}

/**
 * Reads a store's locations and inventory settings (screen 44).
 *
 * @param storeId - The store.
 * @returns Its locations in priority order, and its settings.
 */
export async function fetchStoreLocationList(storeId: string): Promise<StoreLocationsRecord> {
  return requestGraphql(STORE_LOCATIONS, { storeId });
}

/**
 * Links a shared location to a store.
 *
 * @param storeId - The store.
 * @param locationId - The location.
 * @returns The store's locations.
 */
export async function linkWarehouseToStore(
  storeId: string,
  locationId: string,
): Promise<readonly StoreLocationRecord[]> {
  return (await requestGraphql(LINK_STORE_LOCATION, { storeId, locationId })).linkStoreLocation;
}

/**
 * Adds a location of the store's own.
 *
 * @param storeId - The store.
 * @param input - Its details.
 * @returns The store's locations.
 */
export async function addOwnStoreLocation(
  storeId: string,
  input: LocationInput,
): Promise<readonly StoreLocationRecord[]> {
  return (await requestGraphql(CREATE_STORE_LOCATION, { storeId, input })).createStoreLocation;
}

/**
 * Changes a store's settings for one location (online orders, pickup, enabled).
 *
 * @param storeId - The store.
 * @param locationId - The location.
 * @param input - The settings to change.
 * @returns The store's locations.
 */
export async function updateStoreLocationLink(
  storeId: string,
  locationId: string,
  input: LocationLinkInput,
): Promise<readonly StoreLocationRecord[]> {
  return (await requestGraphql(UPDATE_STORE_LOCATION, { storeId, locationId, input }))
    .updateStoreLocation;
}

/**
 * Orders a store's locations (the first fulfils online orders first).
 *
 * @param storeId - The store.
 * @param locationIds - Every linked location, in order.
 * @returns The store's locations.
 */
export async function sortStoreLocationLinks(
  storeId: string,
  locationIds: readonly string[],
): Promise<readonly StoreLocationRecord[]> {
  return (await requestGraphql(REORDER_STORE_LOCATIONS, { storeId, locationIds: [...locationIds] }))
    .reorderStoreLocations;
}

/**
 * Unlinks a location from a store.
 *
 * @param storeId - The store.
 * @param locationId - The location.
 * @returns The store's locations.
 */
export async function removeWarehouseFromStore(
  storeId: string,
  locationId: string,
): Promise<readonly StoreLocationRecord[]> {
  return (await requestGraphql(UNLINK_STORE_LOCATION, { storeId, locationId })).unlinkStoreLocation;
}

/**
 * Saves a store's inventory settings.
 *
 * @param storeId - The store.
 * @param input - The fulfilment rule and the protection of other stores' stock.
 * @returns The saved settings.
 */
export async function submitInventorySettings(
  storeId: string,
  input: InventorySettingsInput,
): Promise<InventorySettingsInput> {
  return (await requestGraphql(SAVE_INVENTORY_SETTINGS, { storeId, input }))
    .saveStoreInventorySettings;
}
