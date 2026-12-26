/**
 * The payment apps' contract (P5-05, ADR-0030): what the checkout asks of a payment provider,
 * and the signature of the webhooks it sends. A provider never gives the platform a card
 * number: the shopper types it in the provider's own fields or page (PCI SAQ A).
 * @module app-sdk
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** A payment's state at the provider. */
export type ProviderPaymentStatus =
  'requiresPaymentMethod' | 'requiresAction' | 'succeeded' | 'failed' | 'canceled';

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
}

/** A payment provider, as an app implements it. */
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
   * @returns The event, or `null` when it is not genuine.
   */
  verifyWebhook(headers: Headers, body: string): VerifiedPaymentWebhook | null;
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
