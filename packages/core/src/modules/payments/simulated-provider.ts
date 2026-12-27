/**
 * The payment simulator's adapter (P5-05, ADR-0030): a `PaymentProvider` that talks to the
 * simulator served by the API (`/payment-simulator`, only with `PAYMENT_SIMULATOR`), over
 * HTTP with a key and signed webhooks, the way a real provider's adapter does. Each app it
 * plays is connected like a real one (P5-06, ADR-0031), with simulator keys: `sk_test_sim_…`
 * or `sk_live_sim_…` (one containing `reject` is refused, for tests).
 * @module payments
 */
import {
  WEBHOOK_SIGNATURE_HEADER,
  verifyWebhookSignature,
  type PaymentAppConnector,
  type PaymentEntry,
  type PaymentProvider,
  type ProviderPayment,
  type ProviderRefund,
  type VerifiedPaymentWebhook,
} from '@zkzok/app-sdk/payments';
import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { PaymentAppRegistry } from './catalog.ts';

/** Where the simulator is, and its secrets. */
export interface SimulatedPaymentProviderOptions {
  /** The simulator as the server reaches it, e.g. `http://127.0.0.1:3000/payment-simulator`. */
  readonly apiUrl: string;
  /** The simulator as browsers reach it (its fields and pages). */
  readonly publicUrl: string;
  /** The app the simulator plays (`stripe`, `paypal`, `tap`): its webhooks go there. */
  readonly account: string;
  readonly apiKey: string;
  readonly webhookSecret: string;
  /** `fetch`, replaceable in tests. */
  readonly fetch?: typeof fetch;
}

/** The simulator's payment, as it answers. */
const SIMULATED_PAYMENT = z.object({
  id: z.string(),
  status: z.enum([
    'requiresPaymentMethod',
    'requiresAction',
    'requiresCapture',
    'succeeded',
    'failed',
    'canceled',
  ]),
  amount: z.number().int(),
  currency: z.string(),
  failureCode: z.string().nullable(),
  metadata: z.record(z.string(), z.string()),
});

/** The simulator's refund, as it answers. */
const SIMULATED_REFUND = z.object({
  id: z.string(),
  status: z.enum(['pending', 'succeeded', 'failed']),
  amount: z.number().int(),
});

/** The simulator's webhook body. */
const SIMULATED_EVENT = z.object({
  id: z.string().min(1).max(100),
  type: z.string().min(1).max(64),
  paymentRef: z.string().min(1).max(100),
  refundRef: z.string().min(1).max(100).nullable(),
  metadata: z.record(z.string(), z.string()),
});

/** The apps the simulator plays until their adapters arrive, and how each takes the card. */
const SIMULATED_APPS: Readonly<Record<string, 'fields' | 'redirect'>> = {
  stripe: 'fields',
  tap: 'fields',
  paypal: 'redirect',
};

/**
 * Derives the simulator's key and webhook secret from the server's secret, so the API (which
 * serves it) and the worker (which refunds) share them without another setting.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The key and the webhook secret.
 */
export function createPaymentSimulatorKeys(secret: string): {
  readonly apiKey: string;
  readonly webhookSecret: string;
} {
  const hashPurpose = (purpose: string) =>
    createHmac('sha256', secret).update(`payment-simulator:${purpose}`).digest('hex');
  return {
    apiKey: `sk_sim_${hashPurpose('api-key')}`,
    webhookSecret: `whsec_${hashPurpose('webhook')}`,
  };
}

/**
 * Creates the simulator's adapter for one app.
 *
 * @param options - Where the simulator is, the app it plays, and its secrets.
 * @returns The provider.
 * @see createPaymentSimulatorKeys - its secrets.
 */
export function createSimulatedPaymentProvider(
  options: SimulatedPaymentProviderOptions,
): PaymentProvider {
  const send = options.fetch ?? fetch;
  /**
   * Calls the simulator's API.
   *
   * @param path - Under `/v1`.
   * @param body - The JSON body, for a POST.
   * @param idempotencyKey - The key, for an operation that moves money.
   * @returns The JSON answer.
   * @throws Error when the simulator refuses.
   */
  const requestSimulator = async (
    path: string,
    body?: object,
    idempotencyKey?: string,
  ): Promise<unknown> => {
    const response = await send(`${options.apiUrl}/v1${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      throw new Error(`The payment simulator answered ${String(response.status)}.`);
    }
    return response.json();
  };
  const readPayment = (value: unknown): ProviderPayment => SIMULATED_PAYMENT.parse(value);
  return {
    async createPayment(request) {
      const answer = z
        .object({ payment: SIMULATED_PAYMENT, clientSecret: z.string() })
        .parse(
          await requestSimulator(
            '/payments',
            { ...request, idempotencyKey: undefined, account: options.account },
            request.idempotencyKey,
          ),
        );
      const id = encodeURIComponent(answer.payment.id);
      const secret = encodeURIComponent(answer.clientSecret);
      const entry: PaymentEntry =
        request.entry === 'fields'
          ? {
              kind: 'fields',
              origin: new URL(options.publicUrl).origin,
              fieldsUrl: `${options.publicUrl}/fields/${id}?secret=${secret}`,
            }
          : { kind: 'redirect', url: `${options.publicUrl}/checkout/${id}?secret=${secret}` };
      return { payment: answer.payment, entry };
    },
    async retrievePayment(paymentRef) {
      return readPayment(await requestSimulator(`/payments/${encodeURIComponent(paymentRef)}`));
    },
    async capturePayment(paymentRef, idempotencyKey) {
      return readPayment(
        await requestSimulator(
          `/payments/${encodeURIComponent(paymentRef)}/capture`,
          {},
          idempotencyKey,
        ),
      );
    },
    async voidPayment(paymentRef, idempotencyKey) {
      return readPayment(
        await requestSimulator(
          `/payments/${encodeURIComponent(paymentRef)}/void`,
          {},
          idempotencyKey,
        ),
      );
    },
    async refundPayment(paymentRef, amount, idempotencyKey): Promise<ProviderRefund> {
      return SIMULATED_REFUND.parse(
        await requestSimulator(
          `/payments/${encodeURIComponent(paymentRef)}/refunds`,
          { amount },
          idempotencyKey,
        ),
      );
    },
    async retrieveRefund(refundRef) {
      return SIMULATED_REFUND.parse(
        await requestSimulator(`/refunds/${encodeURIComponent(refundRef)}`),
      );
    },
    verifyWebhook(headers, body): Promise<VerifiedPaymentWebhook | null> {
      if (
        !verifyWebhookSignature(options.webhookSecret, body, headers.get(WEBHOOK_SIGNATURE_HEADER))
      ) {
        return Promise.resolve(null);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return Promise.resolve(null);
      }
      const event = SIMULATED_EVENT.safeParse(parsed);
      if (!event.success) return Promise.resolve(null);
      return Promise.resolve({
        eventId: event.data.id,
        type: event.data.type,
        paymentRef: event.data.paymentRef,
        refundRef: event.data.refundRef,
        metadata: event.data.metadata,
      });
    },
    // The payouts page's reads (P5-07): sample figures of a test account, so the page shows
    // in development and browser tests; the simulator keeps no ledger of its own.
    retrieveBalance: () =>
      Promise.resolve({
        available: [{ amount: 125_500, currency: 'JOD' }],
        pending: [{ amount: 52_000, currency: 'JOD' }],
      }),
    listPayouts: () =>
      Promise.resolve(
        SIMULATED_PAYOUTS.map((payout, index) => ({
          ...payout,
          id: `po_sim_${options.account}_${String(index + 1)}`,
          currency: 'JOD',
          destination: 'Simulator Bank •••• 0000',
          failureCode: null,
        })),
      ),
    listDisputes: () => Promise.resolve([]),
  };
}

/** The simulator's sample payouts: one on its way, one paid. */
const SIMULATED_PAYOUTS = [
  { amount: 214_000, status: 'inTransit' as const, arrivalDate: new Date('2026-12-04T00:00:00Z') },
  { amount: 268_820, status: 'paid' as const, arrivalDate: new Date('2026-12-02T00:00:00Z') },
];

/** The simulator's keys: `<pk|sk>_<test|live>_sim_<8+ characters>`. */
const SIMULATOR_KEY = /^(pk|sk)_(test|live)_sim_[A-Za-z0-9]{8,}$/u;

/** The currencies the simulator charges in: every store currency the platform offers. */
const SIMULATOR_CURRENCIES = ['JOD', 'USD', 'EUR', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'EGP'];

/**
 * The payment apps' connectors while the simulator plays them (P5-06): connected with
 * simulator keys like a real app, Stripe and Tap with fields in the page, PayPal with its own
 * page. Their webhooks go to the store's address with the simulator's shared secret.
 *
 * @param options - Where the simulator is and its secrets (without the app).
 * @returns The registry.
 * @see createSimulatedPaymentProvider - each app's adapter.
 */
export function createSimulatedPaymentRegistry(
  options: Omit<SimulatedPaymentProviderOptions, 'account'>,
): PaymentAppRegistry {
  const made = new Map(
    Object.entries(SIMULATED_APPS).map(([account, entry]): [string, PaymentAppConnector] => {
      const provider = createSimulatedPaymentProvider({ ...options, account });
      return [
        account,
        {
          // The real app's field names (PayPal: a client id and secret), simulator keys in each.
          credentialFields:
            account === 'paypal'
              ? [
                  { name: 'clientId', secret: false },
                  { name: 'clientSecret', secret: true },
                ]
              : [
                  { name: 'publishableKey', secret: false },
                  { name: 'secretKey', secret: true },
                ],
          currencies: SIMULATOR_CURRENCIES,
          entry,
          readDashboardUrl: () => `${options.publicUrl}/dashboard`,
          checkCredentials(credentials, mode) {
            const keys = Object.values(credentials);
            const shapes = keys.map((key) => SIMULATOR_KEY.exec(key));
            if (
              keys.length < 2 ||
              shapes.some((shape) => !shape) ||
              keys.some((key) => key.includes('reject'))
            ) {
              return Promise.resolve('invalid');
            }
            return Promise.resolve(
              shapes.every((shape) => shape?.[2] === mode) ? null : 'modeMismatch',
            );
          },
          registerWebhook: () => Promise.resolve({ id: null, secret: null }),
          removeWebhook: () => Promise.resolve(),
          createProvider: () => provider,
        },
      ];
    }),
  );
  return (appId) => made.get(appId) ?? null;
}
