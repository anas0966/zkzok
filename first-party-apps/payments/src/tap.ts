/**
 * The Tap app (P5-06, ADR-0031): Charges on Tap's hosted page (`source.id = src_all`); each
 * charge and refund carries the store's address in `post.url`, so there is no endpoint to
 * register. A notification is never believed for what it says: it only names a charge or
 * refund, which is then read from Tap with the store's secret key (as Tap's own plugins do).
 * @module payment-apps
 */
import type {
  PaymentAppConnector,
  PaymentAppMode,
  PaymentProvider,
  ProviderPayment,
  ProviderRefund,
} from '@zkzok/app-sdk/payments';
import { z } from 'zod';
import {
  ProviderRequestError,
  formatMajorAmount,
  readCredentialProblem,
  readMinorAmount,
  requestProvider,
} from './http.ts';

/** Where the adapter reaches Tap; replaceable in tests. */
export interface TapOptions {
  readonly apiUrl?: string;
  readonly fetch?: typeof fetch;
}

/**
 * The store currencies Tap charges in (P5-06). Not yet checked against Tap's documentation
 * (ADR-0031): corrected once it is.
 */
const TAP_CURRENCIES = ['KWD', 'SAR', 'AED', 'BHD', 'QAR', 'OMR', 'EGP', 'JOD', 'USD', 'EUR'];

const TAP_METADATA = z.record(z.string(), z.coerce.string()).catch({});

const TAP_CHARGE = z.object({
  id: z.string(),
  status: z.string(),
  amount: z.number(),
  currency: z.string(),
  metadata: TAP_METADATA.optional(),
  response: z.object({ code: z.string().optional() }).optional(),
  transaction: z.object({ url: z.string().optional() }).optional(),
});

const TAP_REFUND = z.object({
  id: z.string(),
  status: z.string(),
  amount: z.number(),
  currency: z.string(),
  charge_id: z.string().optional(),
});

/** What a notification names: a charge (`chg_…`) or a refund (`re_…`) with its charge. */
const TAP_NOTICE = z.object({
  id: z.string().regex(/^(chg|re)_[A-Za-z0-9]{6,64}$/u),
  charge_id: z.string().optional(),
});

/** Tap's charge states that end in a declined or failed card. */
const TAP_FAILED = new Set(['DECLINED', 'FAILED', 'RESTRICTED', 'TIMEDOUT', 'UNKNOWN']);

/**
 * Reads Tap's error code from its error answer.
 *
 * @param answer - The answer's JSON.
 * @returns The code, if any.
 */
function readTapErrorCode(answer: unknown): string | null {
  const parsed = z
    .object({ errors: z.array(z.object({ code: z.coerce.string() })) })
    .safeParse(answer);
  return parsed.success ? (parsed.data.errors[0]?.code ?? null) : null;
}

/**
 * Tells which mode a Tap key belongs to from its prefix (`pk_test_…`, `sk_live_…`).
 *
 * @param key - The key.
 * @param kind - `pk` or `sk`.
 * @returns Its mode, or `null` when it is not such a key.
 */
function readTapKeyMode(key: string, kind: 'pk' | 'sk'): PaymentAppMode | null {
  const match = /^([a-z]{2})_(test|live)_[A-Za-z0-9]{10,}$/u.exec(key);
  if (match?.[1] !== kind) return null;
  return match[2] === 'live' ? 'live' : 'test';
}

/**
 * Maps a Tap charge to the contract's payment.
 *
 * @param charge - The charge.
 * @returns The payment.
 */
function readTapPayment(charge: z.infer<typeof TAP_CHARGE>): ProviderPayment {
  let status: ProviderPayment['status'] = 'requiresPaymentMethod';
  let failureCode: string | null = null;
  if (charge.status === 'CAPTURED') status = 'succeeded';
  else if (charge.status === 'AUTHORIZED' || charge.status === 'IN_PROGRESS') {
    status = 'requiresAction';
  } else if (
    charge.status === 'CANCELLED' ||
    charge.status === 'VOID' ||
    charge.status === 'ABANDONED'
  ) {
    status = 'canceled';
  } else if (TAP_FAILED.has(charge.status)) {
    status = 'failed';
    failureCode = charge.response?.code ?? charge.status.toLowerCase();
  }
  return {
    id: charge.id,
    status,
    amount: readMinorAmount(charge.amount, charge.currency),
    currency: charge.currency,
    failureCode,
    metadata: charge.metadata ?? {},
  };
}

/**
 * Maps a Tap refund's state to the contract's.
 *
 * @param refund - The refund.
 * @returns The refund.
 */
function readTapRefund(refund: z.infer<typeof TAP_REFUND>): ProviderRefund {
  let status: ProviderRefund['status'] = 'pending';
  if (refund.status === 'REFUNDED' || refund.status === 'SUCCEEDED') status = 'succeeded';
  else if (['FAILED', 'DECLINED', 'CANCELLED'].includes(refund.status)) status = 'failed';
  return {
    id: refund.id,
    status,
    amount: readMinorAmount(refund.amount, refund.currency),
  };
}

/**
 * Builds Tap's provider for a store's secret key.
 *
 * @param secretKey - The store's secret key.
 * @param webhookUrl - The store's address, sent with each charge and refund.
 * @param options - Where Tap is.
 * @returns The provider.
 * @see createTapConnector - its connection.
 */
export function createTapProvider(
  secretKey: string,
  webhookUrl: string,
  options: TapOptions = {},
): PaymentProvider {
  const apiUrl = options.apiUrl ?? 'https://api.tap.company';
  const fetchFromProvider = options.fetch ?? fetch;
  const requestTap = (method: 'GET' | 'POST', path: string, json?: unknown): Promise<unknown> =>
    requestProvider(
      fetchFromProvider,
      {
        method,
        url: `${apiUrl}${path}`,
        headers: { authorization: `Bearer ${secretKey}` },
        ...(json === undefined ? {} : { body: { json } }),
      },
      readTapErrorCode,
    );
  const readCharge = async (chargeId: string) =>
    TAP_CHARGE.parse(await requestTap('GET', `/v2/charges/${encodeURIComponent(chargeId)}`));
  const readRefund = async (refundId: string) =>
    TAP_REFUND.parse(await requestTap('GET', `/v2/refunds/${encodeURIComponent(refundId)}`));
  return {
    async createPayment(request) {
      const phone = /^\+(\d{1,3})(\d{6,14})$/u.exec(request.customer.phone.replace(/\s/gu, ''));
      const charge = TAP_CHARGE.parse(
        await requestTap('POST', '/v2/charges', {
          amount: Number(formatMajorAmount(request.amount, request.currency)),
          currency: request.currency,
          threeDSecure: true,
          save_card: false,
          description: `#${String(request.orderNumber)}`,
          metadata: request.metadata,
          reference: { transaction: request.metadata.paymentId, order: request.metadata.orderId },
          customer: {
            first_name: request.customer.firstName,
            last_name: request.customer.lastName,
            ...(request.customer.email ? { email: request.customer.email } : {}),
            ...(phone ? { phone: { country_code: phone[1], number: phone[2] } } : {}),
          },
          source: { id: 'src_all' },
          post: { url: webhookUrl },
          redirect: { url: request.returnUrl },
        }),
      );
      const url = charge.transaction?.url;
      if (!url) throw new Error('Tap gave no page for the payment.');
      return { payment: readTapPayment(charge), entry: { kind: 'redirect', url } };
    },
    async retrievePayment(paymentRef) {
      return readTapPayment(await readCharge(paymentRef));
    },
    // Charges are captured by Tap itself: nothing waits.
    async capturePayment(paymentRef) {
      return readTapPayment(await readCharge(paymentRef));
    },
    async voidPayment(paymentRef) {
      return readTapPayment(await readCharge(paymentRef));
    },
    async refundPayment(paymentRef, amount, idempotencyKey) {
      const charge = await readCharge(paymentRef);
      return readTapRefund(
        TAP_REFUND.parse(
          await requestTap('POST', '/v2/refunds', {
            charge_id: paymentRef,
            amount: Number(formatMajorAmount(amount, charge.currency)),
            currency: charge.currency,
            reason: 'requested_by_customer',
            reference: { merchant: idempotencyKey },
            post: { url: webhookUrl },
          }),
        ),
      );
    },
    async retrieveRefund(refundRef) {
      return readTapRefund(await readRefund(refundRef));
    },
    async verifyWebhook(_headers, body) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const notice = TAP_NOTICE.safeParse(parsed);
      if (!notice.success) return null;
      // Read from Tap with the store's key: the event is what Tap says now, never the body.
      try {
        if (notice.data.id.startsWith('re_')) {
          const refund = await readRefund(notice.data.id);
          return {
            eventId: `${refund.id}:${refund.status}`,
            type: `refund.${refund.status.toLowerCase()}`,
            paymentRef: refund.charge_id ?? '',
            refundRef: refund.id,
            metadata: {},
          };
        }
        const charge = await readCharge(notice.data.id);
        return {
          eventId: `${charge.id}:${charge.status}`,
          type: `charge.${charge.status.toLowerCase()}`,
          paymentRef: charge.id,
          refundRef: null,
          metadata: charge.metadata ?? {},
        };
      } catch (error) {
        // A charge Tap does not know for this key is not the store's.
        if (error instanceof ProviderRequestError && error.status >= 400 && error.status < 500) {
          return null;
        }
        throw error;
      }
    },
  };
}

/**
 * The Tap app's connector: a publishable and a secret key of one mode (by their prefix),
 * checked by reading a charge that cannot exist (a refused key answers 401).
 *
 * @param options - Where Tap is.
 * @returns The connector.
 * @see createTapProvider - the provider it builds.
 */
export function createTapConnector(options: TapOptions = {}): PaymentAppConnector {
  const apiUrl = options.apiUrl ?? 'https://api.tap.company';
  const fetchFromProvider = options.fetch ?? fetch;
  return {
    credentialFields: [
      { name: 'publishableKey', secret: false },
      { name: 'secretKey', secret: true },
    ],
    currencies: TAP_CURRENCIES,
    entry: 'redirect',
    // Tap's official sources offer no balance, payout or dispute read (P5-07): its dashboard.
    readDashboardUrl: () => 'https://businesses.tap.company',
    async checkCredentials(credentials, mode) {
      const publishable = readTapKeyMode(credentials['publishableKey'] ?? '', 'pk');
      const secret = readTapKeyMode(credentials['secretKey'] ?? '', 'sk');
      if (!publishable || !secret) return 'invalid';
      if (publishable !== mode || secret !== mode) return 'modeMismatch';
      try {
        await requestProvider(
          fetchFromProvider,
          {
            method: 'GET',
            url: `${apiUrl}/v2/charges/chg_zkzok_key_check`,
            headers: { authorization: `Bearer ${credentials['secretKey'] ?? ''}` },
          },
          readTapErrorCode,
        );
        return null;
      } catch (error) {
        // Not found (or refused as malformed) means the key itself was accepted.
        if (
          error instanceof ProviderRequestError &&
          (error.status === 404 || error.status === 400)
        ) {
          return null;
        }
        return readCredentialProblem(error);
      }
    },
    registerWebhook: () => Promise.resolve({ id: null, secret: null }),
    removeWebhook: () => Promise.resolve(),
    createProvider: (connection) =>
      createTapProvider(connection.credentials['secretKey'] ?? '', connection.webhookUrl, options),
  };
}
