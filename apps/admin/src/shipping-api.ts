/**
 * GraphQL operations of the shipping screens (Figma 42 and 121, P4-03c), typed from the API's
 * schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const ZONE_FIELDS = parseGraphql(`
  fragment ShippingZoneFields on ShippingZone {
    id name countries regions restOfWorld codEnabled codFee
    rates { id name minDays maxDays price minSubtotal maxSubtotal regions cutoff codAllowed }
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
