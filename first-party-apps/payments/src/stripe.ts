/**
 * The Stripe app (P5-06, ADR-0031): the shopper pays on Stripe's hosted Checkout page; the
 * store's keys check themselves against Stripe, its webhook endpoint is created with the
 * store's address, and every event is checked with that endpoint's signing secret, then read
 * back from Stripe. The account's balance, payouts and disputes are read for the store's
 * payouts page (P5-07). Plain HTTP against `api.stripe.com` (form bodies, `Idempotency-Key`).
 * @module payment-apps
 */
import {
  verifyWebhookSignature,
  type PaymentAppConnector,
  type PaymentAppMode,
  type PaymentProvider,
  type ProviderBalance,
  type ProviderDispute,
  type ProviderPayment,
  type ProviderPayout,
  type ProviderRefund,
  type VerifiedPaymentWebhook,
} from '@zkzok/app-sdk/payments';
import { z } from 'zod';
import { readCredentialProblem, readCurrencyDigits, requestProvider } from './http.ts';

/** Where the adapter reaches Stripe; replaceable in tests. */
export interface StripeOptions {
  readonly apiUrl?: string;
  readonly fetch?: typeof fetch;
}

/** The events the store's endpoint receives. */
const STRIPE_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'refund.updated',
  'refund.failed',
  // A chargeback: the store is alerted (P5-07).
  'charge.dispute.created',
] as const;

/**
 * The store currencies Stripe charges in (P5-06). Three-decimal currencies (JOD, KWD, BHD,
 * OMR) are charged in whole tens of their minor unit, Stripe's rule for them.
 */
const STRIPE_CURRENCIES = ['JOD', 'USD', 'EUR', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'EGP'];

const STRIPE_METADATA = z.record(z.string(), z.string()).catch({});

const STRIPE_SESSION = z.object({
  id: z.string(),
  url: z.string().nullable().optional(),
  status: z.enum(['open', 'complete', 'expired']).nullable(),
  payment_status: z.enum(['paid', 'unpaid', 'no_payment_required']),
  amount_total: z.number().int().nullable(),
  currency: z.string().nullable(),
  metadata: STRIPE_METADATA,
  payment_intent: z
    .union([
      z.string(),
      z.object({
        id: z.string(),
        last_payment_error: z.object({ code: z.string().optional() }).nullable().optional(),
      }),
    ])
    .nullable()
    .optional(),
});

const STRIPE_REFUND = z.object({
  id: z.string(),
  amount: z.number().int(),
  status: z.string().nullable(),
});

const STRIPE_AMOUNTS = z.array(z.object({ amount: z.number().int(), currency: z.string() }));

const STRIPE_BALANCE = z.object({ available: STRIPE_AMOUNTS, pending: STRIPE_AMOUNTS });

const STRIPE_PAYOUTS = z.object({
  // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
  data: z.array(
    z.object({
      id: z.string(),
      amount: z.number().int(),
      currency: z.string(),
      status: z.string(),
      arrival_date: z.number().int(),
      failure_code: z.string().nullable().optional(),
      destination: z
        .union([
          z.string(),
          z.object({ bank_name: z.string().nullable().optional(), last4: z.string().optional() }),
        ])
        .nullable()
        .optional(),
    }),
  ),
});

const STRIPE_DISPUTE = z.object({
  id: z.string(),
  amount: z.number().int(),
  currency: z.string(),
  reason: z.string(),
  status: z.string().optional(),
  created: z.number().int().optional(),
  evidence_details: z.object({ due_by: z.number().int().nullable() }).optional(),
  payment_intent: z
    .union([z.string(), z.object({ metadata: STRIPE_METADATA.optional() })])
    .nullable()
    .optional(),
});

const STRIPE_DISPUTES = z.object({
  // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
  data: z.array(STRIPE_DISPUTE),
});

/** Stripe's payout states, as the contract names them. */
const PAYOUT_STATUSES: Readonly<Record<string, ProviderPayout['status']>> = {
  paid: 'paid',
  pending: 'pending',
  in_transit: 'inTransit',
  canceled: 'canceled',
  failed: 'failed',
};

/** Stripe's dispute states, as the contract names them. */
const DISPUTE_STATUSES: Readonly<Record<string, ProviderDispute['status']>> = {
  needs_response: 'needsResponse',
  warning_needs_response: 'needsResponse',
  under_review: 'underReview',
  warning_under_review: 'underReview',
  won: 'won',
  lost: 'lost',
  warning_closed: 'closed',
  prevented: 'closed',
};

/**
 * Stripe's dashboard for an account of a mode.
 *
 * @param mode - Test or live.
 * @returns Its address (without a trailing slash).
 */
function readStripeDashboardUrl(mode: PaymentAppMode): string {
  return mode === 'test' ? 'https://dashboard.stripe.com/test' : 'https://dashboard.stripe.com';
}

/**
 * Maps a Stripe dispute to the contract's.
 *
 * @param dispute - The dispute.
 * @param mode - The account's mode, for its dashboard link.
 * @returns The dispute.
 */
function readStripeDispute(
  dispute: z.infer<typeof STRIPE_DISPUTE>,
  mode: PaymentAppMode,
): ProviderDispute {
  const status = DISPUTE_STATUSES[dispute.status ?? ''] ?? 'underReview';
  const intent = dispute.payment_intent;
  const dueBy = dispute.evidence_details?.due_by ?? null;
  return {
    id: dispute.id,
    amount: dispute.amount,
    currency: dispute.currency.toUpperCase(),
    reason: dispute.reason,
    status,
    respondBy: status === 'needsResponse' && dueBy !== null ? new Date(dueBy * 1000) : null,
    openedAt: new Date((dispute.created ?? 0) * 1000),
    orderId: typeof intent === 'object' ? (intent?.metadata?.['orderId'] ?? null) : null,
    dashboardUrl: `${readStripeDashboardUrl(mode)}/disputes/${encodeURIComponent(dispute.id)}`,
  };
}

const STRIPE_EVENT = z.object({
  id: z.string().min(1).max(255),
  type: z.string().min(1).max(100),
  // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's events.
  data: z.object({
    object: z.object({ id: z.string(), metadata: STRIPE_METADATA.optional() }).loose(),
  }),
});

/**
 * Reads Stripe's error code from its error answer.
 *
 * @param answer - The answer's JSON.
 * @returns The code, if any.
 */
export function readStripeErrorCode(answer: unknown): string | null {
  const parsed = z
    .object({ error: z.object({ code: z.string().optional(), type: z.string().optional() }) })
    .safeParse(answer);
  return parsed.success ? (parsed.data.error.code ?? parsed.data.error.type ?? null) : null;
}

/**
 * Tells which mode a Stripe key belongs to from its prefix (`pk_test_…`, `sk_live_…`,
 * `rk_live_…` for a restricted key).
 *
 * @param key - The key.
 * @param kinds - The prefixes it may have.
 * @returns Its mode, or `null` when it is not such a key.
 */
function readStripeKeyMode(key: string, kinds: readonly string[]): PaymentAppMode | null {
  const match = /^([a-z]{2})_(test|live)_[A-Za-z0-9]{10,}$/u.exec(key);
  if (!match || !kinds.includes(match[1] ?? '')) return null;
  return match[2] === 'live' ? 'live' : 'test';
}

/**
 * Maps a Checkout Session to the contract's payment.
 *
 * @param session - The session.
 * @returns The payment.
 */
function readStripePayment(session: z.infer<typeof STRIPE_SESSION>): ProviderPayment {
  const intent = session.payment_intent;
  const failure = typeof intent === 'object' ? (intent?.last_payment_error?.code ?? null) : null;
  let status: ProviderPayment['status'] = 'requiresPaymentMethod';
  if (session.status === 'expired') status = 'canceled';
  else if (session.status === 'complete') {
    status = session.payment_status === 'unpaid' ? 'requiresAction' : 'succeeded';
  }
  return {
    id: session.id,
    status,
    amount: session.amount_total ?? 0,
    currency: (session.currency ?? '').toUpperCase(),
    failureCode: failure,
    metadata: session.metadata,
  };
}

/**
 * Maps a Stripe refund's state to the contract's.
 *
 * @param refund - The refund.
 * @returns The refund.
 */
function readStripeRefund(refund: z.infer<typeof STRIPE_REFUND>): ProviderRefund {
  let status: ProviderRefund['status'] = 'pending';
  if (refund.status === 'succeeded') status = 'succeeded';
  else if (refund.status === 'failed' || refund.status === 'canceled') status = 'failed';
  return { id: refund.id, status, amount: refund.amount };
}

/**
 * Checks a Stripe signature header (`t=…,v1=…[,v1=…]`): any of its `v1` signatures may hold,
 * as Stripe sends one per secret while a secret is rolled.
 *
 * @param secret - The endpoint's signing secret.
 * @param body - The raw body.
 * @param header - The `stripe-signature` header.
 * @param now - The moment of checking.
 * @returns True when genuine and recent.
 * @see verifyWebhookSignature - the check of each signature.
 */
export function verifyStripeSignature(
  secret: string,
  body: string,
  header: string | null,
  now: Date = new Date(),
): boolean {
  const parts = (header ?? '').split(',').map((part) => part.trim());
  const timestamp = parts.find((part) => part.startsWith('t='));
  if (!timestamp) return false;
  return parts
    .filter((part) => part.startsWith('v1='))
    .some((signature) => verifyWebhookSignature(secret, body, `${timestamp},${signature}`, now));
}

/**
 * Builds Stripe's provider for a store's keys.
 *
 * @param secretKey - The store's secret (or restricted) key.
 * @param webhookSecret - Its endpoint's signing secret.
 * @param options - Where Stripe is.
 * @returns The provider.
 * @see createStripeConnector - its connection.
 */
export function createStripeProvider(
  secretKey: string,
  webhookSecret: string | null,
  options: StripeOptions = {},
): PaymentProvider {
  const apiUrl = options.apiUrl ?? 'https://api.stripe.com';
  const fetchFromProvider = options.fetch ?? fetch;
  const requestStripe = (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<unknown> =>
    requestProvider(
      fetchFromProvider,
      {
        method,
        url: `${apiUrl}${path}`,
        headers: {
          authorization: `Bearer ${secretKey}`,
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(form ? { body: { form } } : {}),
      },
      readStripeErrorCode,
    );
  // The key's own prefix tells its mode, for the dashboard's links.
  const mode: PaymentAppMode = readStripeKeyMode(secretKey, ['sk', 'rk']) ?? 'live';
  const readSession = async (sessionId: string) =>
    STRIPE_SESSION.parse(
      await requestStripe(
        'GET',
        `/v1/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent`,
      ),
    );
  return {
    async createPayment(request) {
      if (readCurrencyDigits(request.currency) === 3 && request.amount % 10 !== 0) {
        throw new Error('Stripe charges three-decimal currencies in whole tens.');
      }
      const form = new URLSearchParams({
        mode: 'payment',
        success_url: request.returnUrl,
        cancel_url: request.returnUrl,
        client_reference_id: request.metadata.paymentId,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': request.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(request.amount),
        'line_items[0][price_data][product_data][name]': `#${String(request.orderNumber)}`,
      });
      if (request.customer.email) form.set('customer_email', request.customer.email);
      for (const [key, value] of Object.entries(request.metadata)) {
        form.set(`metadata[${key}]`, value);
        form.set(`payment_intent_data[metadata][${key}]`, value);
      }
      const session = STRIPE_SESSION.parse(
        await requestStripe('POST', '/v1/checkout/sessions', form, request.idempotencyKey),
      );
      if (!session.url) throw new Error('Stripe gave no page for the payment.');
      return { payment: readStripePayment(session), entry: { kind: 'redirect', url: session.url } };
    },
    async retrievePayment(paymentRef) {
      return readStripePayment(await readSession(paymentRef));
    },
    // Checkout takes the money itself: nothing waits to be captured.
    async capturePayment(paymentRef) {
      return readStripePayment(await readSession(paymentRef));
    },
    async voidPayment(paymentRef) {
      const session = await readSession(paymentRef);
      if (session.status !== 'open') return readStripePayment(session);
      await requestStripe('POST', `/v1/checkout/sessions/${encodeURIComponent(paymentRef)}/expire`);
      return readStripePayment(await readSession(paymentRef));
    },
    async refundPayment(paymentRef, amount, idempotencyKey) {
      const session = await readSession(paymentRef);
      const intent = session.payment_intent;
      const intentId = typeof intent === 'string' ? intent : intent?.id;
      if (!intentId) throw new Error('The Stripe payment has nothing to refund.');
      const refund = STRIPE_REFUND.parse(
        await requestStripe(
          'POST',
          '/v1/refunds',
          new URLSearchParams({
            payment_intent: intentId,
            amount: String(amount),
            // Its webhooks name the session the store knows the payment by.
            'metadata[sessionId]': paymentRef,
          }),
          idempotencyKey,
        ),
      );
      return readStripeRefund(refund);
    },
    async retrieveRefund(refundRef) {
      return readStripeRefund(
        STRIPE_REFUND.parse(
          await requestStripe('GET', `/v1/refunds/${encodeURIComponent(refundRef)}`),
        ),
      );
    },
    verifyWebhook(headers, body): Promise<VerifiedPaymentWebhook | null> {
      if (
        !webhookSecret ||
        !verifyStripeSignature(webhookSecret, body, headers.get('stripe-signature'))
      ) {
        return Promise.resolve(null);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return Promise.resolve(null);
      }
      const event = STRIPE_EVENT.safeParse(parsed);
      if (!event.success) return Promise.resolve(null);
      const object = event.data.data.object;
      const metadata = object.metadata ?? {};
      if (event.data.type === 'charge.dispute.created') {
        const dispute = STRIPE_DISPUTE.safeParse(object);
        if (!dispute.success) return Promise.resolve(null);
        return Promise.resolve({
          eventId: event.data.id,
          type: event.data.type,
          paymentRef: '',
          refundRef: null,
          metadata: {},
          dispute: {
            id: dispute.data.id,
            amount: dispute.data.amount,
            currency: dispute.data.currency.toUpperCase(),
            reason: dispute.data.reason,
          },
        });
      }
      const isRefund = event.data.type.startsWith('refund.');
      return Promise.resolve({
        eventId: event.data.id,
        type: event.data.type,
        // A refund names its session in its metadata; an event of another kind matches nothing.
        paymentRef: isRefund ? (metadata['sessionId'] ?? '') : object.id,
        refundRef: isRefund ? object.id : null,
        metadata,
      });
    },
    async retrieveBalance(): Promise<ProviderBalance> {
      const balance = STRIPE_BALANCE.parse(await requestStripe('GET', '/v1/balance'));
      const normalizeAmounts = (rows: z.infer<typeof STRIPE_AMOUNTS>) =>
        rows.map((row) => ({ amount: row.amount, currency: row.currency.toUpperCase() }));
      return {
        available: normalizeAmounts(balance.available),
        pending: normalizeAmounts(balance.pending),
      };
    },
    async listPayouts(): Promise<ProviderPayout[]> {
      const payouts = STRIPE_PAYOUTS.parse(
        await requestStripe('GET', '/v1/payouts?limit=10&expand[]=data.destination'),
      );
      return payouts.data.map((payout) => {
        const bank = typeof payout.destination === 'object' ? payout.destination : null;
        return {
          id: payout.id,
          amount: payout.amount,
          currency: payout.currency.toUpperCase(),
          status: PAYOUT_STATUSES[payout.status] ?? 'pending',
          arrivalDate: new Date(payout.arrival_date * 1000),
          destination: bank?.last4
            ? [bank.bank_name, `•••• ${bank.last4}`].filter(Boolean).join(' ')
            : null,
          failureCode: payout.failure_code ?? null,
        };
      });
    },
    async listDisputes(): Promise<ProviderDispute[]> {
      const disputes = STRIPE_DISPUTES.parse(
        await requestStripe('GET', '/v1/disputes?limit=20&expand[]=data.payment_intent'),
      );
      return disputes.data.map((dispute) => readStripeDispute(dispute, mode));
    },
  };
}

/**
 * The Stripe app's connector: a publishable and a secret key of one mode, checked by reading
 * the account's Checkout Sessions; the store's endpoint is created for the events it handles.
 *
 * @param options - Where Stripe is.
 * @returns The connector.
 * @see createStripeProvider - the provider it builds.
 */
export function createStripeConnector(options: StripeOptions = {}): PaymentAppConnector {
  const apiUrl = options.apiUrl ?? 'https://api.stripe.com';
  const fetchFromProvider = options.fetch ?? fetch;
  const requestStripe = (
    secretKey: string,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    form?: URLSearchParams,
  ): Promise<unknown> =>
    requestProvider(
      fetchFromProvider,
      {
        method,
        url: `${apiUrl}${path}`,
        headers: { authorization: `Bearer ${secretKey}` },
        ...(form ? { body: { form } } : {}),
      },
      readStripeErrorCode,
    );
  return {
    credentialFields: [
      { name: 'publishableKey', secret: false },
      { name: 'secretKey', secret: true },
    ],
    currencies: STRIPE_CURRENCIES,
    entry: 'redirect',
    readDashboardUrl: readStripeDashboardUrl,
    async checkCredentials(credentials, mode) {
      const publishable = readStripeKeyMode(credentials['publishableKey'] ?? '', ['pk']);
      const secret = readStripeKeyMode(credentials['secretKey'] ?? '', ['sk', 'rk']);
      if (!publishable || !secret) return 'invalid';
      if (publishable !== mode || secret !== mode) return 'modeMismatch';
      try {
        await requestStripe(credentials['secretKey'] ?? '', 'GET', '/v1/checkout/sessions?limit=1');
        return null;
      } catch (error) {
        return readCredentialProblem(error);
      }
    },
    async registerWebhook(credentials, _mode, url) {
      const form = new URLSearchParams({ url, description: 'zkzok' });
      STRIPE_EVENTS.forEach((event, index) => {
        form.set(`enabled_events[${String(index)}]`, event);
      });
      const endpoint = z
        .object({ id: z.string(), secret: z.string() })
        .parse(
          await requestStripe(
            credentials['secretKey'] ?? '',
            'POST',
            '/v1/webhook_endpoints',
            form,
          ),
        );
      return { id: endpoint.id, secret: endpoint.secret };
    },
    async removeWebhook(credentials, _mode, webhookId) {
      await requestStripe(
        credentials['secretKey'] ?? '',
        'DELETE',
        `/v1/webhook_endpoints/${encodeURIComponent(webhookId)}`,
      );
    },
    createProvider: (connection) =>
      createStripeProvider(
        connection.credentials['secretKey'] ?? '',
        connection.webhook.secret,
        options,
      ),
  };
}
