/**
 * The payments module's vocabulary (P5-05, ADR-0030): an attempt's states, and how each
 * payment app takes the card.
 * @module payments
 */
import type { PaymentProvider } from '@zkzok/app-sdk/payments';

/** An attempt to pay an order by card, as the platform keeps it. */
export const PAYMENT_ATTEMPT_STATUSES = [
  'pending',
  'requiresAction',
  'succeeded',
  'failed',
  'canceled',
] as const;
export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

/** A refund sent to a payment app. */
export const PAYMENT_REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type PaymentRefundStatus = (typeof PAYMENT_REFUND_STATUSES)[number];

/** A payment app's provider and how it takes the card. */
export interface ResolvedPaymentApp {
  readonly provider: PaymentProvider;
  /** The provider's fields in the page, or its own page (PayPal). */
  readonly entry: 'fields' | 'redirect';
}

/** Finds a payment app's provider; `null` while it has none (no adapter, no keys). */
export type PaymentProviderRegistry = (appId: string) => ResolvedPaymentApp | null;

/** The events the payments module's consumer handles. */
export const PAYMENT_CONSUMER_KINDS = ['order.refundSubmitted', 'payment.refundDue'] as const;
