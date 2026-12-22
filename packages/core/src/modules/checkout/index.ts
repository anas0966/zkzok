/**
 * Public entry of the checkout module (ADR-0027). P4-03b: the store's payment and checkout
 * settings; the cart and the checkout itself join in P4-04 and P4-05.
 * @module checkout
 */
export { CheckoutError, type CheckoutErrorCode } from './errors.ts';
export * from './rules.ts';
export { storeCheckoutSettings, storePaymentSettings } from './schema.ts';
export {
  readStoreCheckoutSettings,
  readStorePaymentSettings,
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  type CheckoutSettings,
  type PaymentSettings,
  type PaymentSettingsDependencies,
} from './settings.ts';
export { registerCheckoutGraphql } from './graphql.ts';
