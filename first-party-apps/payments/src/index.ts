/**
 * The first-party payment apps (P5-06, ADR-0031): Stripe, PayPal and Tap, each connected by a
 * store with its own keys, the shopper paying on the provider's hosted page.
 * @module payment-apps
 */
import type { PaymentAppConnector } from '@zkzok/app-sdk/payments';
import { createPayPalConnector } from './paypal.ts';
import { createStripeConnector } from './stripe.ts';
import { createTapConnector } from './tap.ts';

export { createPayPalConnector, createPayPalProvider } from './paypal.ts';
export { createStripeConnector, createStripeProvider, verifyStripeSignature } from './stripe.ts';
export { createStripeBillingGateway, type StripeBillingOptions } from './stripe-billing.ts';
export { createTapConnector, createTapProvider } from './tap.ts';

/**
 * The payment apps' connectors by app id, as the App Store lists them (`stripe`, `paypal`,
 * `tap`).
 *
 * @returns The registry: an app's connector, or `null` for an app that is not a payment app.
 * @see createStripeConnector - Stripe.
 * @see createPayPalConnector - PayPal.
 * @see createTapConnector - Tap.
 */
export function createFirstPartyPaymentRegistry(): (appId: string) => PaymentAppConnector | null {
  const connectors = new Map<string, PaymentAppConnector>([
    ['stripe', createStripeConnector()],
    ['paypal', createPayPalConnector()],
    ['tap', createTapConnector()],
  ]);
  return (appId) => connectors.get(appId) ?? null;
}
