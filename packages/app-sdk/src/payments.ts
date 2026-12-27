/**
 * The payment apps' contract (P5-05, ADR-0030): what the checkout asks of a payment provider,
 * and the signature of the webhooks it sends. A provider never gives the platform a card
 * number: the shopper types it in the provider's own fields or page (PCI SAQ A).
 * @module app-sdk
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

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

/** A payment app's mode: test keys and cards, or real money (P5-06, ADR-0031). */
export const PAYMENT_APP_MODES = ['test', 'live'] as const;
export type PaymentAppMode = (typeof PAYMENT_APP_MODES)[number];

/** One credential a payment app asks the merchant for, e.g. Stripe's secret key. */
export interface PaymentAppCredentialField {
  /** Its name in the credentials, e.g. `secretKey`. */
  readonly name: string;
  /** Whether it is secret: never shown again, only its last 4 characters. */
  readonly secret: boolean;
}

/** Why a payment app refused a merchant's keys. */
export type PaymentCredentialProblem =
  /** The provider did not accept them. */
  | 'invalid'
  /** A test key in live mode, or the other way round. */
  | 'modeMismatch'
  /** The provider could not be reached; nothing was saved. */
  | 'unreachable';

/** Where a payment app sends a store's events, as registered at the provider. */
export interface PaymentWebhookRegistration {
  /** The provider's id of the endpoint, to remove it later; `null` when there is none. */
  readonly id: string | null;
  /** The endpoint's signing secret, when the provider gives one. */
  readonly secret: string | null;
}

/** A store's connection to a payment app: what its provider is built from. */
export interface PaymentAppConnection {
  readonly mode: PaymentAppMode;
  /** The merchant's credentials, by field name (decrypted, server-side only). */
  readonly credentials: Readonly<Record<string, string>>;
  readonly webhook: PaymentWebhookRegistration;
  /** The store's webhook address at the platform. */
  readonly webhookUrl: string;
}

/**
 * A payment app as the platform connects it to a store (P5-06, ADR-0031): what it asks the
 * merchant for, which currencies it takes, how it checks keys and registers its webhook, and
 * the provider it builds for a store.
 */
export interface PaymentAppConnector {
  readonly credentialFields: readonly PaymentAppCredentialField[];
  /** The ISO currencies it charges in; the card option shows only for these. */
  readonly currencies: readonly string[];
  /** Where the shopper gives their card. */
  readonly entry: 'fields' | 'redirect';
  /**
   * The provider's dashboard for an account of a mode, where the merchant sees what the
   * platform cannot read (P5-07).
   *
   * @param mode - Test or live.
   * @returns The address.
   */
  readDashboardUrl(mode: PaymentAppMode): string;
  /**
   * Checks the merchant's keys with the provider, and that they belong to the mode.
   *
   * @param credentials - The keys, by field name.
   * @param mode - The mode chosen.
   * @returns `null` when accepted, else why not.
   */
  checkCredentials(
    credentials: Readonly<Record<string, string>>,
    mode: PaymentAppMode,
  ): Promise<PaymentCredentialProblem | null>;
  /**
   * Registers the store's webhook address at the provider, when it has such an endpoint.
   *
   * @param credentials - The keys.
   * @param mode - The mode.
   * @param url - The store's webhook address.
   * @returns The endpoint's id and secret (both `null` when the provider sends to a URL given
   *   with each payment).
   */
  registerWebhook(
    credentials: Readonly<Record<string, string>>,
    mode: PaymentAppMode,
    url: string,
  ): Promise<PaymentWebhookRegistration>;
  /**
   * Removes a webhook endpoint registered before (when the merchant disconnects or replaces
   * their keys).
   *
   * @param credentials - The keys it was registered with.
   * @param mode - The mode.
   * @param webhookId - The endpoint's id.
   * @returns Resolves once removed.
   */
  removeWebhook(
    credentials: Readonly<Record<string, string>>,
    mode: PaymentAppMode,
    webhookId: string,
  ): Promise<void>;
  /**
   * Builds the provider of a store's connection.
   *
   * @param connection - The store's keys, mode and webhook.
   * @returns The provider.
   */
  createProvider(connection: PaymentAppConnection): PaymentProvider;
}

/** How old a webhook may be (seconds) before it counts as replayed. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** The header carrying a webhook's signature. */
export const WEBHOOK_SIGNATURE_HEADER = 'x-zkzok-signature';

/**
 * Signs a webhook body the way providers commonly do: `t=<seconds>,v1=<HMAC-SHA256 of
 * "<seconds>.<body>">`.
 *
 * @param secret - The shared webhook secret.
 * @param body - The raw body.
 * @param now - The moment of signing.
 * @returns The header's value.
 * @see verifyWebhookSignature - its check.
 */
export function signWebhookBody(secret: string, body: string, now: Date = new Date()): string {
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

/**
 * Checks a webhook signature in constant time, and that it was signed within the tolerance.
 *
 * @param secret - The shared webhook secret.
 * @param body - The raw body, as received.
 * @param header - The signature header's value.
 * @param now - The moment of checking.
 * @returns True when genuine and recent.
 * @see signWebhookBody - the signing.
 */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | null,
  now: Date = new Date(),
): boolean {
  const parts = new Map(
    (header ?? '').split(',').map((part) => {
      const [key = '', ...value] = part.trim().split('=');
      return [key, value.join('=')] as const;
    }),
  );
  const timestamp = parts.get('t') ?? '';
  const signature = parts.get('v1') ?? '';
  if (!/^\d{1,12}$/u.test(timestamp) || !/^[0-9a-f]{64}$/u.test(signature)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
