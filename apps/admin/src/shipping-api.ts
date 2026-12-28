/**
 * GraphQL operations of the shipping screens (Figma 42 and 121, P4-03c; boxes, carriers and
 * live rates, P5-08), typed from the API's
 * schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const ZONE_FIELDS = parseGraphql(`
  fragment ShippingZoneFields on ShippingZone {
    id name countries regions restOfWorld codEnabled codFee
    rates {
      id name minDays maxDays price minSubtotal maxSubtotal regions cutoff codAllowed
      carrier { appId service fallbackPrice }
    }
  }
`);

/** A zone with its rates as screens 42 and 121 show it. */
export type ShippingZoneRecord = ResultOf<typeof ZONE_FIELDS>;

/** A rate of a zone. */
export type ShippingRateRecord = ShippingZoneRecord['rates'][number];

const SHIPPING_ZONES = parseGraphql(
  `query StoreShippingZones($storeId: ID!) {
    storeShippingZones(storeId: $storeId) { ...ShippingZoneFields }
  }`,
  [ZONE_FIELDS],
);

const SAVE_SHIPPING_ZONE = parseGraphql(
  `mutation SaveShippingZone($storeId: ID!, $zoneId: ID, $input: ShippingZoneInput!) {
    saveShippingZone(storeId: $storeId, zoneId: $zoneId, input: $input) { ...ShippingZoneFields }
  }`,
  [ZONE_FIELDS],
);

/** What a zone save sends. */
export type ShippingZoneInput = VariablesOf<typeof SAVE_SHIPPING_ZONE>['input'];

const UPDATE_ZONE_COD = parseGraphql(
  `mutation UpdateShippingZoneCod($storeId: ID!, $zoneId: ID!, $input: ShippingZoneCodInput!) {
    updateShippingZoneCod(storeId: $storeId, zoneId: $zoneId, input: $input) { ...ShippingZoneFields }
  }`,
  [ZONE_FIELDS],
);

const DELETE_SHIPPING_ZONE = parseGraphql(`
  mutation DeleteShippingZone($storeId: ID!, $zoneId: ID!) {
    deleteShippingZone(storeId: $storeId, zoneId: $zoneId)
  }
`);

/**
 * The query key of a store's shipping zones.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildShippingZonesQueryKey(storeId: string): unknown[] {
  return ['shippingZones', storeId];
}

/**
 * Reads the store's shipping zones with their rates (42).
 *
 * @param storeId - The store.
 * @returns The zones, in order.
 */
export async function requestShippingZones(storeId: string): Promise<ShippingZoneRecord[]> {
  return (await requestGraphql(SHIPPING_ZONES, { storeId })).storeShippingZones;
}

/**
 * Saves a zone whole with its rates (121).
 *
 * @param storeId - The store.
 * @param zoneId - The zone, or `null` for a new one.
 * @param input - The zone.
 * @returns The saved zone.
 * @throws GraphqlRequestError `VALIDATION` naming the field (`countries`, `rates.1.price`…),
 *   `LIMIT_REACHED`.
 */
export async function submitShippingZone(
  storeId: string,
  zoneId: string | null,
  input: ShippingZoneInput,
): Promise<ShippingZoneRecord> {
  return (await requestGraphql(SAVE_SHIPPING_ZONE, { storeId, zoneId, input })).saveShippingZone;
}

/**
 * Turns cash on delivery on or off in a zone and sets its fee (42's second card).
 *
 * @param storeId - The store.
 * @param zoneId - The zone.
 * @param input - On or off, and the fee in minor units.
 * @param input.codEnabled - On or off.
 * @param input.codFee - The fee.
 * @returns The zone.
 */
export async function submitShippingZoneCod(
  storeId: string,
  zoneId: string,
  input: { readonly codEnabled: boolean; readonly codFee: number },
): Promise<ShippingZoneRecord> {
  return (await requestGraphql(UPDATE_ZONE_COD, { storeId, zoneId, input })).updateShippingZoneCod;
}

/**
 * Deletes a zone with its rates.
 *
 * @param storeId - The store.
 * @param zoneId - The zone.
 * @returns Nothing.
 */
export async function submitShippingZoneDeletion(storeId: string, zoneId: string): Promise<void> {
  await requestGraphql(DELETE_SHIPPING_ZONE, { storeId, zoneId });
}

const PACKAGE_FIELDS = parseGraphql(`
  fragment ShippingPackageFields on ShippingPackage {
    id name lengthCm widthCm heightCm weightGrams isDefault
  }
`);

const SHIPPING_PACKAGES = parseGraphql(
  `query StoreShippingPackages($storeId: ID!) {
    storeShippingPackages(storeId: $storeId) { ...ShippingPackageFields }
  }`,
  [PACKAGE_FIELDS],
);

const SAVE_SHIPPING_PACKAGE = parseGraphql(
  `mutation SaveShippingPackage($storeId: ID!, $packageId: ID, $input: ShippingPackageInput!) {
    saveShippingPackage(storeId: $storeId, packageId: $packageId, input: $input) {
      ...ShippingPackageFields
    }
  }`,
  [PACKAGE_FIELDS],
);

const DELETE_SHIPPING_PACKAGE = parseGraphql(`
  mutation DeleteShippingPackage($storeId: ID!, $packageId: ID!) {
    deleteShippingPackage(storeId: $storeId, packageId: $packageId)
  }
`);

const STORE_CARRIERS = parseGraphql(`
  query StoreCarriers($storeId: ID!) {
    storeCarriers(storeId: $storeId) { appId appName mode status services { code name } }
  }
`);

/** A box the store ships in (42, P5-08). */
export type ShippingPackageRecord = ResultOf<typeof PACKAGE_FIELDS>;

/** A box as the dialog saves it. */
export type ShippingPackageInput = VariablesOf<typeof SAVE_SHIPPING_PACKAGE>['input'];

/** A shipping app connected to the store, with its services (42, 121). */
export type StoreCarrierRecord = ResultOf<typeof STORE_CARRIERS>['storeCarriers'][number];

/**
 * The query key of a store's boxes.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildShippingPackagesQueryKey(storeId: string): unknown[] {
  return ['shippingPackages', storeId];
}

/**
 * Reads the store's boxes, the default first (42).
 *
 * @param storeId - The store.
 * @returns The boxes.
 */
export async function requestShippingPackages(storeId: string): Promise<ShippingPackageRecord[]> {
  return (await requestGraphql(SHIPPING_PACKAGES, { storeId })).storeShippingPackages;
}

/**
 * Saves a box; a new one without an id.
 *
 * @param storeId - The store.
 * @param packageId - The box, or `null` for a new one.
 * @param input - Its name, sides and weight.
 * @returns The saved box.
 * @throws GraphqlRequestError `VALIDATION` naming the field, `LIMIT_REACHED`.
 */
export async function submitShippingPackage(
  storeId: string,
  packageId: string | null,
  input: ShippingPackageInput,
): Promise<ShippingPackageRecord> {
  return (await requestGraphql(SAVE_SHIPPING_PACKAGE, { storeId, packageId, input }))
    .saveShippingPackage;
}

/**
 * Deletes a box (the next becomes the default when it was).
 *
 * @param storeId - The store.
 * @param packageId - The box.
 * @returns Nothing.
 */
export async function submitShippingPackageDeletion(
  storeId: string,
  packageId: string,
): Promise<void> {
  await requestGraphql(DELETE_SHIPPING_PACKAGE, { storeId, packageId });
}

/**
 * The query key of the store's connected carriers.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildStoreCarriersQueryKey(storeId: string): unknown[] {
  return ['storeCarriers', storeId];
}

/**
 * Reads the shipping apps connected to the store, with their services.
 *
 * @param storeId - The store.
 * @returns The carriers.
 */
export async function requestStoreCarriers(storeId: string): Promise<StoreCarrierRecord[]> {
  return (await requestGraphql(STORE_CARRIERS, { storeId })).storeCarriers;
}

const ORDER_LABEL_QUOTES = parseGraphql(`
  query OrderLabelQuotes(
    $storeId: ID!
    $orderId: ID!
    $locationId: ID!
    $packageId: ID
    $weightGrams: Int!
  ) {
    orderLabelQuotes(
      storeId: $storeId
      orderId: $orderId
      locationId: $locationId
      packageId: $packageId
      weightGrams: $weightGrams
    ) {
      codAmount
      quotes { appId appName service serviceName amount currency minDays maxDays }
    }
  }
`);

/** What each connected carrier asks for a shipment's label, cheapest first (57). */
export type OrderLabelQuotesRecord = ResultOf<typeof ORDER_LABEL_QUOTES>['orderLabelQuotes'];

/** What a label is priced for: where it leaves from, in which box, and its weight. */
export type LabelQuoteParcel = Omit<VariablesOf<typeof ORDER_LABEL_QUOTES>, 'storeId' | 'orderId'>;

/**
 * The query key of a shipment's label quotes.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param parcel - The location, box and weight.
 * @returns The key.
 */
export function buildOrderLabelQuotesQueryKey(
  storeId: string,
  orderId: string,
  parcel: LabelQuoteParcel,
): unknown[] {
  return ['orderLabelQuotes', storeId, orderId, parcel];
}

/**
 * Asks each connected carrier what a label for this shipment costs (57, orders: edit).
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param parcel - The location it leaves from, the box and the weight in grams.
 * @returns The quotes, cheapest first, and the cash the courier collects.
 * @throws GraphqlRequestError `VALIDATION` on `weightGrams`, `packageId` or `locationId`.
 */
export async function requestOrderLabelQuotes(
  storeId: string,
  orderId: string,
  parcel: LabelQuoteParcel,
): Promise<OrderLabelQuotesRecord> {
  return (await requestGraphql(ORDER_LABEL_QUOTES, { storeId, orderId, ...parcel }))
    .orderLabelQuotes;
}
