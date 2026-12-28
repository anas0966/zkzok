/**
 * The payment apps' contract (P5-05, ADR-0030): what the checkout asks of a payment provider,
 * and the signature of the webhooks it sends. A provider never gives the platform a card
 * number: the shopper types it in the provider's own fields or page (PCI SAQ A).
 * @module app-sdk
 */
import {
  APP_MODES,
  type AppConnection,
  type AppConnector,
  type AppCredentialField,
  type AppCredentialProblem,
  type AppMode,
  type AppWebhookRegistration,
} from './connections.ts';

/**
 * A payment's state at the provider. `requiresCapture`: the shopper approved it and the
 * platform takes the money (PayPal's orders, P5-06).
 */
export type ProviderPaymentStatus =
  | 'requiresPaymentMethod'
  | 'requiresAction'
  | 'requiresCapture'
  | 'succeeded'
  | 'failed'
  | 'canceled';

/** A refund's state at the provider. */
export type ProviderRefundStatus = 'pending' | 'succeeded' | 'failed';

/** How the shopper gives their card: the provider's fields in the page, or its own page. */
export type PaymentEntry =
  | {
      readonly kind: 'fields';
      /** Where the provider's fields are served; the checkout's policy allows it. */
      readonly origin: string;
      /** The address of the fields for this payment, framed in the checkout. */
      readonly fieldsUrl: string;
    }
  | {
      readonly kind: 'redirect';
      /** The provider's page; it sends the shopper back to `returnUrl`. */
      readonly url: string;
    };

/** What the checkout asks for: an amount for one order, and where to come back. */
export interface CreatePaymentRequest {
  /** In the currency's minor unit (ADR-0016), from the saved order. */
  readonly amount: number;
  readonly currency: string;
  /** Our references, returned in every webhook of the payment. */
  readonly metadata: {
    readonly storeId: string;
    readonly orderId: string;
    readonly paymentId: string;
  };
  /** Where the provider sends the shopper back after its page or a bank check. */
  readonly returnUrl: string;
  /** Fields in the page when the shopper can run them; its page otherwise. */
  readonly entry: 'fields' | 'redirect';
  /** The same key gives the same payment: a retried request charges once. */
  readonly idempotencyKey: string;
  /** The order's number as the shopper knows it, for the provider's page (P5-06). */
  readonly orderNumber: number;
  /** Who pays; some providers ask for them (Tap). */
  readonly customer: {
    readonly firstName: string;
    readonly lastName: string;
    readonly email: string | null;
    /** International form, e.g. `+962791234567`. */
    readonly phone: string;
  };
}

/** A payment as the provider reports it. */
export interface ProviderPayment {
  /** The provider's reference. */
  readonly id: string;
  readonly status: ProviderPaymentStatus;
  readonly amount: number;
  readonly currency: string;
  /** Why it failed, in the provider's words (`card_declined`, `authentication_failed`…). */
  readonly failureCode: string | null;
  readonly metadata: Readonly<Record<string, string>>;
}

/** A refund as the provider reports it. */
export interface ProviderRefund {
  readonly id: string;
  readonly status: ProviderRefundStatus;
  readonly amount: number;
}

/** A webhook once its signature and time were checked. */
/** A dispute (chargeback) a provider reported (P5-07), as its webhook names it. */
export interface WebhookDispute {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  /** The provider's reason code, e.g. `fraudulent`, `product_not_received`. */
  readonly reason: string;
}

export interface VerifiedPaymentWebhook {
  /** The provider's event id: an event is handled once. */
  readonly eventId: string;
  /** E.g. `payment.succeeded`, `payment.failed`, `refund.succeeded`. */
  readonly type: string;
  /** The payment it is about (the provider's reference). */
  readonly paymentRef: string;
  /** The refund it is about, for refund events. */
  readonly refundRef: string | null;
  /** Our references, as sent when the payment was created. */
  readonly metadata: Readonly<Record<string, string>>;
  /** Set for a dispute opened at the provider (P5-07): the store is alerted, nothing is kept. */
  readonly dispute?: WebhookDispute;
}

/** A payment provider, as an app implements it. */
/** An amount in one currency's minor unit (ADR-0016). */
export interface ProviderAmount {
  readonly amount: number;
  readonly currency: string;
}

/** A provider account's balance (P5-07): what it may pay out now, and what is on its way. */
export interface ProviderBalance {
  readonly available: readonly ProviderAmount[];
  readonly pending: readonly ProviderAmount[];
}

/** A payout's state at the provider. */
export type ProviderPayoutStatus = 'pending' | 'inTransit' | 'paid' | 'failed' | 'canceled';

/** A payout from the provider to the merchant's bank (P5-07). */
export interface ProviderPayout {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: ProviderPayoutStatus;
  /** When it reaches (or reached) the bank. */
  readonly arrivalDate: Date;
  /** The bank and the account's last 4 digits, when the provider says. */
  readonly destination: string | null;
  readonly failureCode: string | null;
}

/** A dispute's state at the provider. */
export type ProviderDisputeStatus = 'needsResponse' | 'underReview' | 'won' | 'lost' | 'closed';

/** A dispute (chargeback) at the provider (P5-07). */
export interface ProviderDispute {
  readonly id: string;
  readonly amount: number;
  readonly currency: string;
  /** The provider's reason code. */
  readonly reason: string;
  readonly status: ProviderDisputeStatus;
  /** The last day to respond, while a response is due. */
  readonly respondBy: Date | null;
  readonly openedAt: Date;
  /** Our order, when the provider kept our references on the payment. */
  readonly orderId: string | null;
  /** Where the merchant responds, in the provider's dashboard. */
  readonly dashboardUrl: string;
}

export interface PaymentProvider {
  /**
   * Starts a payment for an order.
   *
   * @param request - The amount, our references, the return address and the key.
   * @returns The payment and how the shopper gives their card.
   */
  createPayment(
    request: CreatePaymentRequest,
  ): Promise<{ readonly payment: ProviderPayment; readonly entry: PaymentEntry }>;
  /**
   * Reads a payment's state: the only source of truth for an order (not the browser).
   *
   * @param paymentRef - The provider's reference.
   * @returns The payment.
   */
  retrievePayment(paymentRef: string): Promise<ProviderPayment>;
  /**
   * Takes an authorised payment's money (delayed capture; P5-05 captures at once).
   *
   * @param paymentRef - The provider's reference.
   * @param idempotencyKey - The same key captures once.
   * @returns The payment.
   */
  capturePayment(paymentRef: string, idempotencyKey: string): Promise<ProviderPayment>;
  /**
   * Cancels an authorised payment that was not captured.
   *
   * @param paymentRef - The provider's reference.
   * @param idempotencyKey - The same key cancels once.
   * @returns The payment.
   */
  voidPayment(paymentRef: string, idempotencyKey: string): Promise<ProviderPayment>;
  /**
   * Pays back part or all of a payment; the result comes by webhook.
   *
   * @param paymentRef - The provider's reference.
   * @param amount - In minor units, up to what was paid.
   * @param idempotencyKey - The same key refunds once.
   * @returns The refund, usually `pending`.
   */
  refundPayment(
    paymentRef: string,
    amount: number,
    idempotencyKey: string,
  ): Promise<ProviderRefund>;
  /**
   * Reads a refund's state: settles the order's refund (not the webhook's own word).
   *
   * @param refundRef - The provider's refund reference.
   * @returns The refund.
   */
  retrieveRefund(refundRef: string): Promise<ProviderRefund>;
  /**
   * Checks a webhook's signature and time, and reads what it is about.
   *
   * @param headers - The request's headers.
   * @param body - The raw body, as received.
   * @returns The event, or `null` when it is not genuine (some providers check by API).
   */
  verifyWebhook(headers: Headers, body: string): Promise<VerifiedPaymentWebhook | null>;
  /**
   * Reads the account's balance (P5-07); absent when the provider offers no such read.
   *
   * @returns The balance.
   */
  retrieveBalance?(): Promise<ProviderBalance>;
  /**
   * Lists the latest payouts to the merchant's bank, newest first (P5-07); absent when the
   * provider offers no such read.
   *
   * @returns Up to the last ten payouts.
   */
  listPayouts?(): Promise<ProviderPayout[]>;
  /**
   * Lists the latest disputes, newest first (P5-07); absent when the provider offers no such
   * read.
   *
   * @returns Up to the last twenty disputes.
   */
  listDisputes?(): Promise<ProviderDispute[]>;
}

/** A payment app's mode (P5-06, ADR-0031): the shared connection's mode. */
export const PAYMENT_APP_MODES = APP_MODES;
export type PaymentAppMode = AppMode;
export type PaymentAppCredentialField = AppCredentialField;
export type PaymentCredentialProblem = AppCredentialProblem;
export type PaymentWebhookRegistration = AppWebhookRegistration;
export type PaymentAppConnection = AppConnection;

/**
 * A payment app as the platform connects it to a store (P5-06, ADR-0031, ADR-0032): the
 * shared connection (keys, their check, the webhook), where the shopper gives their card, and
 * the provider it builds for a store.
 */
export interface PaymentAppConnector extends AppConnector {
  /** Where the shopper gives their card. */
  readonly entry: 'fields' | 'redirect';
  /**
   * Builds the provider of a store's connection.
   *
   * @param connection - The store's keys, mode and webhook.
   * @returns The provider.
   */
  createProvider(connection: AppConnection): PaymentProvider;
}

export {
  signWebhookBody,
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_TOLERANCE_SECONDS,
} from './connections.ts';
