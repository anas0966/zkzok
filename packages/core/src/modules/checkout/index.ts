/**
 * Public entry of the checkout module (ADR-0027). P4-03b: the store's payment and checkout
 * settings; P4-03d: its taxes; the cart and the checkout itself join in P4-04 and P4-05.
 * @module checkout
 */
export { CheckoutError, type CheckoutErrorCode } from './errors.ts';
export * from './rules.ts';
export {
  storeCheckoutSettings,
  storePaymentSettings,
  storeTaxRegions,
  storeTaxSettings,
} from './schema.ts';
export * from './tax-rules.ts';
export {
  deleteStoreTaxRegion,
  listStoreTaxRegions,
  readShopperTaxes,
  readStoreTaxSettings,
  saveStoreTaxRegion,
  saveStoreTaxSettings,
  type TaxRegionRecord,
  type TaxSettings,
} from './taxes.ts';
export {
  readStoreCheckoutSettings,
  readShopperCheckoutSettings,
  readShopperPaymentSettings,
  readStorePaymentSettings,
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  type CheckoutSettings,
  type PaymentSettings,
  type PaymentSettingsDependencies,
  type ShopperPaymentSettings,
} from './settings.ts';
export { registerCheckoutGraphql } from './graphql.ts';
export { registerTaxGraphql } from './tax-graphql.ts';
