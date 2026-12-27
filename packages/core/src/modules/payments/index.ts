/**
 * Card payments through payment apps (P5-05, ADR-0030).
 * @module payments
 */
export * from './catalog.ts';
export { registerPaymentsGraphql } from './graphql.ts';
export { PaymentError, type PaymentErrorCode } from './errors.ts';
export { paymentAttempts, paymentEvents, paymentRefunds } from './schema.ts';
export {
  createPaymentConsumers,
  handlePaymentWebhook,
  isStoreTakingCards,
  listOrderPaymentAttempts,
  readOrderPaymentState,
  startOrderPayment,
  type OrderPaymentAttempt,
  type OrderPaymentState,
  type PaymentDependencies,
} from './service.ts';
export {
  createPaymentSimulatorKeys,
  createSimulatedPaymentProvider,
  createSimulatedPaymentRegistry,
  type SimulatedPaymentProviderOptions,
} from './simulated-provider.ts';
