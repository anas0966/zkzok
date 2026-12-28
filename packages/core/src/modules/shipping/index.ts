/**
 * The shipping module (P4-03c): a store's shipping zones and rates, and the pure choice of a
 * zone and its rates the checkout uses (P4-05); its boxes, carriers and live rates (P5-08).
 * @module shipping
 */
export { ShippingError, type ShippingErrorCode } from './errors.ts';
export {
  MAX_DELIVERY_DAYS,
  MAX_SHIPPING_NAME_LENGTH,
  MAX_SHIPPING_ZONES,
  MAX_PACKAGE_SIDE_CM,
  MAX_PACKAGE_WEIGHT_GRAMS,
  MAX_SHIPPING_PACKAGES,
  MAX_ZONE_RATES,
  findShippingZoneOverlap,
  listAvailableShippingRates,
  parseShippingPackageInput,
  parseShippingZoneInput,
  selectShippingZone,
  type ShippingDestination,
  type ShippingPackageInput,
  type ShippingPackageRule,
  type ShippingRateCarrier,
  type ShippingRateCarrierInput,
  type ShippingRateInput,
  type ShippingRateRule,
  type ShippingZoneInput,
  type ShippingZoneRule,
} from './rules.ts';
export {
  shippingEvents,
  shippingPackages,
  shippingProfiles,
  shippingRates,
  shippingZones,
} from './schema.ts';
export {
  cancelShippingLabel,
  handleShippingWebhook,
  requestShipmentLabelQuotes,
  requestShippingLabel,
  type CarrierLabelQuote,
  type LabelQuoteRequest,
  type PurchasedShippingLabel,
  type ShipmentTrackingUpdate,
  type ShippingLabelRequest,
  type ShippingWebhookHandlers,
} from './labels.ts';
export {
  deleteShippingPackage,
  listShippingPackages,
  readDefaultShippingPackage,
  saveShippingPackage,
  type ShippingPackageRecord,
} from './packages.ts';
export {
  FALLBACK_SHIPPING_BOX,
  LIVE_RATE_CACHE_MS,
  LIVE_RATE_TIMEOUT_MS,
  describeLiveRateFallback,
  listStoreCarriers,
  calculateLiveShippingRates,
  resolveStoreCarrier,
  type LiveRateOrder,
  type LiveRatePrice,
  type LiveRateToQuote,
  type ShippingAppRegistry,
  type ShippingCarrierDependencies,
  type StoreCarrier,
} from './carriers.ts';
export {
  createShippingSimulatorKeys,
  createSimulatedShippingRegistry,
  calculateSimulatedParcelRates,
  type SimulatedShippingOptions,
} from './simulated-carrier.ts';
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
