/**
 * The PayPal app (P5-06, ADR-0031): Orders v2 on PayPal's own page; an approved order is
 * captured when the shopper comes back or its webhook arrives (once, by key). The store's
 * client id and secret get an OAuth token; its webhook is created with the store's address and
 * each event is checked by PayPal's own verification call, then read back from PayPal.
 * @module payment-apps
 */
import type {
  PaymentAppConnector,
  PaymentAppMode,
  PaymentProvider,
  ProviderDispute,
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

/** Where the adapter reaches PayPal in each mode; replaceable in tests. */
export interface PayPalOptions {
  readonly apiUrls?: Readonly<Record<PaymentAppMode, string>>;
  readonly fetch?: typeof fetch;
}

/** PayPal's REST hosts. */
const PAYPAL_API_URLS: Readonly<Record<PaymentAppMode, string>> = {
  live: 'https://api-m.paypal.com',
  test: 'https://api-m.sandbox.paypal.com',
};

/** The events the store's webhook receives. */
const PAYPAL_EVENTS = [
  'CHECKOUT.ORDER.APPROVED',
  'PAYMENT.CAPTURE.COMPLETED',
  'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.PENDING',
  'PAYMENT.CAPTURE.REFUNDED',
  'PAYMENT.CAPTURE.REVERSED',
  // A dispute: the store is alerted (P5-07).
  'CUSTOMER.DISPUTE.CREATED',
];

/** The store currencies PayPal charges in (P5-06): of the platform's, only these. */
const PAYPAL_CURRENCIES = ['USD', 'EUR'];

/** The headers PayPal signs a webhook with, as its verification call names them. */
const PAYPAL_SIGNATURE_HEADERS = {
  auth_algo: 'paypal-auth-algo',
  cert_url: 'paypal-cert-url',
  transmission_id: 'paypal-transmission-id',
  transmission_sig: 'paypal-transmission-sig',
  transmission_time: 'paypal-transmission-time',
} as const;

const PAYPAL_AMOUNT = z.object({ currency_code: z.string(), value: z.string() });

const PAYPAL_CAPTURE = z.object({
  id: z.string(),
  status: z.string(),
  amount: PAYPAL_AMOUNT.optional(),
  status_details: z.object({ reason: z.string().optional() }).optional(),
});

const PAYPAL_ORDER = z.object({
  id: z.string(),
  status: z.string(),
  purchase_units: z
    .array(
      z.object({
        amount: PAYPAL_AMOUNT.optional(),
        custom_id: z.string().optional(),
        payments: z.object({ captures: z.array(PAYPAL_CAPTURE).optional() }).optional(),
      }),
    )
    .optional(),
  links: z.array(z.object({ href: z.string(), rel: z.string() })).optional(),
});

const PAYPAL_REFUND = z.object({
  id: z.string(),
  status: z.string(),
  amount: PAYPAL_AMOUNT.optional(),
  custom_id: z.string().optional(),
});

const PAYPAL_DISPUTE = z.object({
  dispute_id: z.string(),
  reason: z.string().optional(),
  status: z.string().optional(),
  dispute_amount: PAYPAL_AMOUNT.optional(),
  seller_response_due_date: z.string().optional(),
  create_time: z.string().optional(),
});

/** PayPal's dispute states, as the contract names them. */
const PAYPAL_DISPUTE_STATUSES: Readonly<Record<string, ProviderDispute['status']>> = {
  OPEN: 'needsResponse',
  WAITING_FOR_SELLER_RESPONSE: 'needsResponse',
  WAITING_FOR_BUYER_RESPONSE: 'underReview',
  UNDER_REVIEW: 'underReview',
  RESOLVED: 'closed',
};

/** PayPal's Resolution Center, where the merchant answers a dispute. */
const PAYPAL_RESOLUTION_CENTER: Readonly<Record<PaymentAppMode, string>> = {
  live: 'https://www.paypal.com/resolutioncenter',
  test: 'https://www.sandbox.paypal.com/resolutioncenter',
};

const PAYPAL_EVENT = z.object({
  id: z.string().min(1).max(255),
  event_type: z.string().min(1).max(100),
  resource: z
    .object({
      // A dispute names itself `dispute_id` instead.
      id: z.string().optional(),
      custom_id: z.string().optional(),
      supplementary_data: z
        .object({ related_ids: z.object({ order_id: z.string().optional() }).optional() })
        .optional(),
    })
    .loose(),
});

/**
 * Reads PayPal's error name (or OAuth error) from its error answer.
 *
 * @param answer - The answer's JSON.
 * @returns The code, if any.
 */
function readPayPalErrorCode(answer: unknown): string | null {
  const parsed = z
    .object({
      name: z.string().optional(),
      error: z.string().optional(),
      details: z.array(z.object({ issue: z.string() })).optional(),
    })
    .safeParse(answer);
  if (!parsed.success) return null;
  return parsed.data.details?.[0]?.issue ?? parsed.data.name ?? parsed.data.error ?? null;
}

/**
 * Packs our references into PayPal's `custom_id` (127 characters at most).
 *
 * @param metadata - The store, order and payment ids.
 * @returns `<storeId>:<orderId>:<paymentId>`.
 * @see readPayPalMetadata - the way back.
 */
function buildPayPalCustomId(metadata: Readonly<Record<string, string>>): string {
  return [metadata['storeId'], metadata['orderId'], metadata['paymentId']].join(':');
}

/**
 * Unpacks our references from PayPal's `custom_id`.
 *
 * @param customId - The `custom_id`.
 * @returns The store, order and payment ids (empty when absent).
 * @see buildPayPalCustomId - the packing.
 */
function readPayPalMetadata(customId: string | undefined): Record<string, string> {
  const [storeId = '', orderId = '', paymentId = ''] = (customId ?? '').split(':');
  return { storeId, orderId, paymentId };
}

/**
 * Maps a PayPal order (and its capture) to the contract's payment.
 *
 * @param order - The order.
 * @returns The payment.
 */
function readPayPalPayment(order: z.infer<typeof PAYPAL_ORDER>): ProviderPayment {
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  const amount = capture?.amount ?? unit?.amount;
  let status: ProviderPayment['status'] = 'requiresPaymentMethod';
  let failureCode: string | null = null;
  if (order.status === 'APPROVED') status = 'requiresCapture';
  else if (order.status === 'VOIDED') status = 'canceled';
  else if (order.status === 'COMPLETED') {
    if (capture?.status === 'PENDING') status = 'requiresAction';
    else if (capture?.status === 'DECLINED' || capture?.status === 'FAILED') {
      status = 'failed';
      failureCode = capture.status_details?.reason?.toLowerCase() ?? 'declined';
    } else status = 'succeeded';
  }
  return {
    id: order.id,
    status,
    amount: amount ? readMinorAmount(amount.value, amount.currency_code) : 0,
    currency: amount?.currency_code ?? '',
    failureCode,
    metadata: readPayPalMetadata(unit?.custom_id),
  };
}

/**
 * Maps a PayPal refund's state to the contract's.
 *
 * @param refund - The refund.
 * @returns The refund.
 */
function readPayPalRefund(refund: z.infer<typeof PAYPAL_REFUND>): ProviderRefund {
  let status: ProviderRefund['status'] = 'pending';
  if (refund.status === 'COMPLETED') status = 'succeeded';
  else if (refund.status === 'CANCELLED' || refund.status === 'FAILED') status = 'failed';
  return {
    id: refund.id,
    status,
    amount: refund.amount ? readMinorAmount(refund.amount.value, refund.amount.currency_code) : 0,
  };
}

/**
 * Calls PayPal with an OAuth token for the store's client, kept until shortly before it ends.
 *
 * @param fetchFromProvider - `fetch`.
 * @param apiUrl - PayPal's host for the mode.
 * @param credentials - The client id and secret.
 * @returns A caller.
 */
function createPayPalCaller(
  fetchFromProvider: typeof fetch,
  apiUrl: string,
  credentials: Readonly<Record<string, string>>,
) {
  let token: { readonly value: string; readonly until: number } | null = null;
  const readToken = async (): Promise<string> => {
    if (token && token.until > Date.now()) return token.value;
    const basic = Buffer.from(
      `${credentials['clientId'] ?? ''}:${credentials['clientSecret'] ?? ''}`,
    ).toString('base64');
    const answer = z.object({ access_token: z.string(), expires_in: z.number() }).parse(
      await requestProvider(
        fetchFromProvider,
        {
          method: 'POST',
          url: `${apiUrl}/v1/oauth2/token`,
          headers: { authorization: `Basic ${basic}` },
          body: { form: new URLSearchParams({ grant_type: 'client_credentials' }) },
        },
        readPayPalErrorCode,
      ),
    );
    token = { value: answer.access_token, until: Date.now() + (answer.expires_in - 60) * 1000 };
    return token.value;
  };
  return {
    readToken,
    call: async (
      method: 'GET' | 'POST' | 'DELETE',
      path: string,
      json?: unknown,
      requestId?: string,
    ): Promise<unknown> =>
      requestProvider(
        fetchFromProvider,
        {
          method,
          url: `${apiUrl}${path}`,
          headers: {
            authorization: `Bearer ${await readToken()}`,
            ...(requestId ? { 'paypal-request-id': requestId } : {}),
          },
          ...(json === undefined ? {} : { body: { json } }),
        },
        readPayPalErrorCode,
      ),
  };
}

/**
 * Builds PayPal's provider for a store's client in a mode.
 *
 * @param mode - Sandbox (`test`) or live.
 * @param credentials - The client id and secret.
 * @param webhookId - The store's webhook id, for PayPal's verification call.
 * @param options - Where PayPal is.
 * @returns The provider.
 * @see createPayPalConnector - its connection.
 */
export function createPayPalProvider(
  mode: PaymentAppMode,
  credentials: Readonly<Record<string, string>>,
  webhookId: string | null,
  options: PayPalOptions = {},
): PaymentProvider {
  const paypal = createPayPalCaller(
    options.fetch ?? fetch,
    (options.apiUrls ?? PAYPAL_API_URLS)[mode],
    credentials,
  );
  const readOrder = async (orderId: string) =>
    PAYPAL_ORDER.parse(
      await paypal.call('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`),
    );
  return {
    async createPayment(request) {
      const order = PAYPAL_ORDER.parse(
        await paypal.call(
          'POST',
          '/v2/checkout/orders',
          {
            intent: 'CAPTURE',
            purchase_units: [
              {
                reference_id: request.metadata.paymentId,
                custom_id: buildPayPalCustomId(request.metadata),
                invoice_id: request.metadata.paymentId,
                description: `#${String(request.orderNumber)}`,
                amount: {
                  currency_code: request.currency,
                  value: formatMajorAmount(request.amount, request.currency),
                },
              },
            ],
            payment_source: {
              paypal: {
                experience_context: {
                  return_url: request.returnUrl,
                  cancel_url: request.returnUrl,
                  user_action: 'PAY_NOW',
                  shipping_preference: 'NO_SHIPPING',
                },
              },
            },
          },
          request.idempotencyKey,
        ),
      );
      const page = order.links?.find(
        (link) => link.rel === 'payer-action' || link.rel === 'approve',
      );
      if (!page) throw new Error('PayPal gave no page for the payment.');
      return { payment: readPayPalPayment(order), entry: { kind: 'redirect', url: page.href } };
    },
    async retrievePayment(paymentRef) {
      return readPayPalPayment(await readOrder(paymentRef));
    },
    async capturePayment(paymentRef, idempotencyKey) {
      try {
        return readPayPalPayment(
          PAYPAL_ORDER.parse(
            await paypal.call(
              'POST',
              `/v2/checkout/orders/${encodeURIComponent(paymentRef)}/capture`,
              {},
              idempotencyKey,
            ),
          ),
        );
      } catch (error) {
        // A declined card: the order stays approved, the shopper may try another.
        if (error instanceof ProviderRequestError && error.status === 422) {
          return {
            ...readPayPalPayment(await readOrder(paymentRef)),
            status: 'failed',
            failureCode: (error.code ?? 'declined').toLowerCase(),
          };
        }
        throw error;
      }
    },
    // An order nobody approved simply expires at PayPal: there is nothing to void.
    async voidPayment(paymentRef) {
      return readPayPalPayment(await readOrder(paymentRef));
    },
    async refundPayment(paymentRef, amount, idempotencyKey) {
      const order = await readOrder(paymentRef);
      const capture = order.purchase_units?.[0]?.payments?.captures?.[0];
      if (!capture?.amount) throw new Error('The PayPal payment has nothing to refund.');
      return readPayPalRefund(
        PAYPAL_REFUND.parse(
          await paypal.call(
            'POST',
            `/v2/payments/captures/${encodeURIComponent(capture.id)}/refund`,
            {
              amount: {
                currency_code: capture.amount.currency_code,
                value: formatMajorAmount(amount, capture.amount.currency_code),
              },
              // Its webhooks name the order the store knows the payment by.
              custom_id: paymentRef,
            },
            idempotencyKey,
          ),
        ),
      );
    },
    async retrieveRefund(refundRef) {
      return readPayPalRefund(
        PAYPAL_REFUND.parse(
          await paypal.call('GET', `/v2/payments/refunds/${encodeURIComponent(refundRef)}`),
        ),
      );
    },
    async verifyWebhook(headers, body) {
      if (!webhookId) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const event = PAYPAL_EVENT.safeParse(parsed);
      if (!event.success) return null;
      const signature: Record<string, string> = {};
      for (const [field, header] of Object.entries(PAYPAL_SIGNATURE_HEADERS)) {
        const value = headers.get(header);
        if (!value) return null;
        signature[field] = value;
      }
      const verdict = await paypal
        .call('POST', '/v1/notifications/verify-webhook-signature', {
          ...signature,
          webhook_id: webhookId,
          webhook_event: parsed,
        })
        .catch((error: unknown) => {
          // PayPal unreachable: the webhook is answered 500 and sent again.
          if (error instanceof ProviderRequestError && error.status >= 400 && error.status < 500) {
            return null;
          }
          throw error;
        });
      const verified = z.object({ verification_status: z.string() }).safeParse(verdict);
      if (!verified.success || verified.data.verification_status !== 'SUCCESS') return null;
      const resource = event.data.resource;
      const type = event.data.event_type;
      if (type === 'CUSTOMER.DISPUTE.CREATED') {
        const dispute = PAYPAL_DISPUTE.safeParse(resource);
        if (!dispute.success) return null;
        const amount = dispute.data.dispute_amount;
        return {
          eventId: event.data.id,
          type,
          paymentRef: '',
          refundRef: null,
          metadata: {},
          dispute: {
            id: dispute.data.dispute_id,
            amount: amount ? readMinorAmount(amount.value, amount.currency_code) : 0,
            currency: amount?.currency_code ?? '',
            reason: dispute.data.reason ?? 'OTHER',
          },
        };
      }
      if (!resource.id) return null;
      let paymentRef = resource.id;
      if (type === 'PAYMENT.CAPTURE.REFUNDED' || type === 'PAYMENT.CAPTURE.REVERSED') {
        paymentRef = resource.custom_id ?? '';
      } else if (type.startsWith('PAYMENT.CAPTURE.')) {
        paymentRef = resource.supplementary_data?.related_ids?.order_id ?? '';
      }
      return {
        eventId: event.data.id,
        type,
        paymentRef,
        refundRef: type === 'PAYMENT.CAPTURE.REFUNDED' ? resource.id : null,
        metadata: {},
      };
    },
    // PayPal's disputes (P5-07); its balance and payouts have no official read (P5-07 analysis).
    async listDisputes(): Promise<ProviderDispute[]> {
      const answer = z
        .object({ items: z.array(PAYPAL_DISPUTE).optional() })
        .parse(await paypal.call('GET', '/v1/customer/disputes?page_size=20'));
      return (answer.items ?? []).map((dispute) => {
        const status = PAYPAL_DISPUTE_STATUSES[dispute.status ?? ''] ?? 'underReview';
        const amount = dispute.dispute_amount;
        return {
          id: dispute.dispute_id,
          amount: amount ? readMinorAmount(amount.value, amount.currency_code) : 0,
          currency: amount?.currency_code ?? '',
          reason: dispute.reason ?? 'OTHER',
          status,
          respondBy:
            status === 'needsResponse' && dispute.seller_response_due_date
              ? new Date(dispute.seller_response_due_date)
              : null,
          openedAt: new Date(dispute.create_time ?? 0),
          orderId: null,
          dashboardUrl: PAYPAL_RESOLUTION_CENTER[mode],
        };
      });
    },
  };
}

/**
 * The PayPal app's connector: a client id and secret, checked by getting a token in the mode's
 * host (a client of the other mode is told apart); the store's webhook is created for the
 * events it handles.
 *
 * @param options - Where PayPal is.
 * @returns The connector.
 * @see createPayPalProvider - the provider it builds.
 */
export function createPayPalConnector(options: PayPalOptions = {}): PaymentAppConnector {
  const fetchFromProvider = options.fetch ?? fetch;
  const apiUrls = options.apiUrls ?? PAYPAL_API_URLS;
  return {
    credentialFields: [
      { name: 'clientId', secret: false },
      { name: 'clientSecret', secret: true },
    ],
    currencies: PAYPAL_CURRENCIES,
    entry: 'redirect',
    readDashboardUrl: (mode) => PAYPAL_RESOLUTION_CENTER[mode],
    async checkCredentials(credentials, mode) {
      try {
        await createPayPalCaller(fetchFromProvider, apiUrls[mode], credentials).readToken();
        return null;
      } catch (error) {
        const problem = readCredentialProblem(error);
        if (problem !== 'invalid') return problem;
      }
      // Refused here: a client of the other mode is named as such.
      const other = mode === 'live' ? 'test' : 'live';
      const accepted = await createPayPalCaller(fetchFromProvider, apiUrls[other], credentials)
        .readToken()
        .then(() => true)
        .catch(() => false);
      return accepted ? 'modeMismatch' : 'invalid';
    },
    async registerWebhook(credentials, mode, url) {
      const webhook = z
        .object({ id: z.string() })
        .parse(
          await createPayPalCaller(fetchFromProvider, apiUrls[mode], credentials).call(
            'POST',
            '/v1/notifications/webhooks',
            { url, event_types: PAYPAL_EVENTS.map((name) => ({ name })) },
          ),
        );
      return { id: webhook.id, secret: null };
    },
    async removeWebhook(credentials, mode, webhookId) {
      await createPayPalCaller(fetchFromProvider, apiUrls[mode], credentials).call(
        'DELETE',
        `/v1/notifications/webhooks/${encodeURIComponent(webhookId)}`,
      );
    },
    createProvider: (connection) =>
      createPayPalProvider(connection.mode, connection.credentials, connection.webhook.id, options),
  };
}
