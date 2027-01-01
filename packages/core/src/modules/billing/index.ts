/**
 * Public entry of the billing module (P5-12, ADR-0035): plans, each store's subscription, its
 * invoices and charges through a gateway (Stripe, or the simulator), the worker's pass, and the
 * services the screens call.
 * @module billing
 */
export * from './rules.ts';
export {
  billingCharges,
  billingInvoiceLines,
  billingInvoices,
  billingPaymentMethods,
  billingPlans,
  storeSubscriptions,
} from './schema.ts';
export {
  createSimulatedBillingGateway,
  SIMULATED_BILLING_CARDS,
  SIMULATED_SIGNATURE_HEADER,
  type BillingGateway,
  type GatewayCharge,
  type SavedCard,
  type SimulatedCardDigits,
} from './gateway.ts';
export {
  runSubscriptionStep,
  runInvoiceCharge,
  ensureStoreSubscription,
  findOpenInvoice,
  createInvoice,
  readBillingPlan,
  runSubscriptionPayment,
  type BillingInvoice,
  type BillingNotice,
  type BillingNotifier,
  type StoreSubscription,
  type WebhookChargeResult,
} from './engine.ts';
export { runBillingPass, startBillingWorker, type BillingWorker } from './pass.ts';
export {
  listBillingPlans,
  retryStorePayment,
  readStoreBilling,
  saveCardFromSetup,
  startCardSetup,
  syncBillingWebhook,
  type BillingCard,
  type StoreBilling,
} from './service.ts';
export {
  updateStorePlan,
  readPlanChangePreview,
  scheduleSubscriptionEnd,
  type PlanChangeInput,
  type PlanChangePreview,
} from './changes.ts';
export { registerBillingGraphql } from './graphql.ts';
export {
  BILLING_NOTICE_KINDS,
  createBillingEmailConsumer,
  recordBillingNotice,
  type BillingEmailDependencies,
} from './notices.ts';
export { renderBillingEmail, BILLING_EMAIL_CATALOGS, type BillingEmail } from './emails.ts';
