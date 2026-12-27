/**
 * The payments module's vocabulary (P5-05, ADR-0030): an attempt's states, and how each
 * payment app takes the card.
 * @module payments
 */
import type { PaymentAppConnector, PaymentProvider } from '@zkzok/app-sdk/payments';
import type { DatabaseClient } from '@zkzok/db';
import type { FieldCipher } from '../../field-cipher.ts';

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
/** Each payment app's connector (P5-06): the real adapters, or the simulator's. */
export type PaymentAppRegistry = (appId: string) => PaymentAppConnector | null;

/** A store's connection to a payment app: working, or refused at its last check. */
export const PAYMENT_CONNECTION_STATUSES = ['connected', 'error'] as const;
export type PaymentConnectionStatus = (typeof PAYMENT_CONNECTION_STATUSES)[number];

/** What the payments services need. */
export interface PaymentDependencies {
  readonly database: DatabaseClient;
  readonly apps: PaymentAppRegistry;
  /** Seals the merchants' keys (P5-06, ADR-0031). */
  readonly cipher: FieldCipher;
  /** The API's public address, where providers send each store's webhooks. */
  readonly webhookBaseUrl: string;
}

/** The events the payments module's consumer handles. */
export const PAYMENT_CONSUMER_KINDS = ['order.refundSubmitted', 'payment.refundDue'] as const;
