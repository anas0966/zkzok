/**
 * Card payments through payment apps (P5-05, ADR-0030), connected by each store with its own
 * keys (P5-06, ADR-0031; the connections live in the apps module, ADR-0032).
 * @module payments
 */
export * from './catalog.ts';
export { registerPaymentAppsGraphql, registerPaymentsGraphql } from './graphql.ts';
export { PaymentError, type PaymentErrorCode } from './errors.ts';
export { paymentAttempts, paymentEvents, paymentRefunds } from './schema.ts';
export { PAYOUTS_CACHE_MS, readStorePayoutsOverview, type PaymentAppPayouts } from './payouts.ts';
export { isPaymentAppCurrency, resolveStorePaymentApp } from './connections.ts';
export {
  createPaymentConsumers,
  handlePaymentWebhook,
  isStoreTakingCards,
  listOrderPaymentAttempts,
  readOrderPaymentState,
  startOrderPayment,
  syncOrderPayment,
  type OrderPaymentAttempt,
  type OrderPaymentState,
} from './service.ts';
export {
  createPaymentSimulatorKeys,
  createSimulatedPaymentProvider,
  createSimulatedPaymentRegistry,
  type SimulatedPaymentProviderOptions,
} from './simulated-provider.ts';
