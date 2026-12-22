/**
 * The shipping module (P4-03c): a store's shipping zones and rates, and the pure choice of a
 * zone and its rates the checkout uses (P4-05).
 * @module shipping
 */
export { ShippingError, type ShippingErrorCode } from './errors.ts';
export {
  MAX_DELIVERY_DAYS,
  MAX_SHIPPING_NAME_LENGTH,
  MAX_SHIPPING_ZONES,
  MAX_ZONE_RATES,
  findShippingZoneOverlap,
  listAvailableShippingRates,
  parseShippingZoneInput,
  selectShippingZone,
  type ShippingDestination,
  type ShippingRateInput,
  type ShippingRateRule,
  type ShippingZoneInput,
  type ShippingZoneRule,
} from './rules.ts';
export { shippingProfiles, shippingRates, shippingZones } from './schema.ts';
export {
  deleteShippingZone,
  listShippingZones,
  readCheckoutShippingZones,
  saveShippingZone,
  updateShippingZoneCod,
  type ShippingZoneCodInput,
  type ShippingZoneRecord,
  type ShippingRateRecord,
} from './zones.ts';
export { registerShippingGraphql } from './graphql.ts';
