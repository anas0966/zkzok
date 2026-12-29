/**
 * Stripe as the platform's billing gateway (P5-12, ADR-0035): each merchant account is a
 * Stripe Customer; its card is saved on Stripe's hosted Checkout in `setup` mode and charged
 * while the owner is away with a PaymentIntent (`off_session`, `confirm`, `Idempotency-Key`).
 * A charge that waited for the bank is settled by the billing webhook, read back from Stripe.
 * The platform's own Stripe account and keys, apart from the stores' Stripe apps.
 * @module payment-apps
 */
import { createHash, randomBytes } from 'node:crypto';
import type { BillingGateway, GatewayCharge, SavedCard } from '@zkzok/app-sdk/billing';
import { z } from 'zod';
import { ProviderRequestError, requestProvider } from './http.ts';
import { readStripeErrorCode, verifyStripeSignature } from './stripe.ts';

/** The platform's Stripe account for billing, and where it is reached (tests replace it). */
export interface StripeBillingOptions {
  /** The platform's secret (or restricted) key. */
  readonly secretKey: string;
  /** The billing webhook endpoint's signing secret, or null when none is set up. */
  readonly webhookSecret: string | null;
  readonly apiUrl?: string;
  readonly fetch?: typeof fetch;
}

/** A PaymentIntent as billing reads it. */
const STRIPE_INTENT = z.object({
  id: z.string(),
  status: z.string(),
  next_action: z
    .object({ redirect_to_url: z.object({ url: z.string().nullable() }).nullable().optional() })
    .nullable()
    .optional(),
  last_payment_error: z
    .object({ code: z.string().optional(), decline_code: z.string().optional() })
    .nullable()
    .optional(),
});

/** A card error's answer: its codes and the PaymentIntent it left behind. */
const STRIPE_CARD_ERROR = z.object({
  error: z.object({
    code: z.string().optional(),
    decline_code: z.string().optional(),
    payment_intent: STRIPE_INTENT.optional(),
  }),
});

/** A completed setup session with its SetupIntent and card expanded. */
const STRIPE_SETUP_SESSIONS = z.object({
  // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
  data: z.array(
    z.object({
      client_reference_id: z.string().nullable(),
      customer: z.union([z.string(), z.object({ id: z.string() })]).nullable(),
      setup_intent: z
        .object({
          status: z.string(),
          payment_method: z
            .object({
              id: z.string(),
              card: z
                .object({
                  brand: z.string(),
                  last4: z.string(),
                  exp_month: z.number().int(),
                  exp_year: z.number().int(),
                })
                .optional(),
            })
            .nullable(),
        })
        .nullable(),
    }),
  ),
});

/** The events the billing endpoint listens to: a charge that waited is settled. */
const BILLING_EVENTS = new Set([
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.processing',
  'payment_intent.requires_action',
]);

const STRIPE_BILLING_EVENT = z.object({
  type: z.string(),
  // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's events.
  data: z.object({ object: z.object({ id: z.string(), object: z.string() }).loose() }),
});

/**
 * Reads what a PaymentIntent says about a charge.
 *
 * @param intent - The PaymentIntent.
 * @returns The charge: `succeeded`; `requiresAction` while the bank or the card network still
 *   decides (`requires_action`, `processing`); otherwise `failed`, with the bank's reason.
 */
function readIntentCharge(intent: z.infer<typeof STRIPE_INTENT>): GatewayCharge {
  if (intent.status === 'succeeded') {
    return { status: 'succeeded', ref: intent.id, declineCode: null, actionUrl: null };
  }
  if (intent.status === 'requires_action' || intent.status === 'processing') {
    return {
      status: 'requiresAction',
      ref: intent.id,
      declineCode: null,
      actionUrl: intent.next_action?.redirect_to_url?.url ?? null,
    };
  }
  const reason = intent.last_payment_error;
  return {
    status: 'failed',
    ref: intent.id,
    declineCode: reason?.decline_code ?? reason?.code ?? 'card_declined',
    actionUrl: null,
  };
}

/**
 * Reads a refused charge (Stripe's 402 card error) as a charge, or nothing for any other
 * failure, which the caller rethrows so the attempt is tried again with the same key.
 *
 * @param error - What the request threw.
 * @param idempotencyKey - The attempt's key, naming the charge when Stripe gave no payment.
 * @returns The charge, or null.
 */
function readCardErrorCharge(error: unknown, idempotencyKey: string): GatewayCharge | null {
  if (!(error instanceof ProviderRequestError) || error.status !== 402) return null;
  const parsed = STRIPE_CARD_ERROR.safeParse(error.answer);
  if (!parsed.success) return null;
  const { code, decline_code: declineCode, payment_intent: intent } = parsed.data.error;
  const ref = intent?.id ?? `key:${idempotencyKey}`;
  // The bank wants the owner to confirm, which an absent owner cannot do (screen 39 asks them).
  if (code === 'authentication_required') {
    return { status: 'requiresAction', ref, declineCode: null, actionUrl: null };
  }
  return {
    status: 'failed',
    ref,
    declineCode: declineCode ?? code ?? 'card_declined',
    actionUrl: null,
  };
}

/**
 * Builds the billing gateway on the platform's Stripe account.
 *
 * @param options - The account's keys, and where Stripe is.
 * @returns The gateway.
 * @see verifyStripeSignature - the webhook's signature.
 */
export function createStripeBillingGateway(options: StripeBillingOptions): BillingGateway {
  const apiUrl = options.apiUrl ?? 'https://api.stripe.com';
  const fetchFromStripe = options.fetch ?? fetch;
  const requestStripe = (
    method: 'GET' | 'POST',
    path: string,
    form?: URLSearchParams,
    idempotencyKey?: string,
  ): Promise<unknown> =>
    requestProvider(
      fetchFromStripe,
      {
        method,
        url: `${apiUrl}${path}`,
        headers: {
          authorization: `Bearer ${options.secretKey}`,
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(form ? { body: { form } } : {}),
      },
      readStripeErrorCode,
    );
  const readIntent = async (intentId: string) =>
    STRIPE_INTENT.parse(
      await requestStripe('GET', `/v1/payment_intents/${encodeURIComponent(intentId)}`),
    );
  return {
    id: 'stripe',
    async startCardSetup(request) {
      let customer = request.customerRef;
      if (!customer) {
        const created = z.object({ id: z.string() }).parse(
          await requestStripe(
            'POST',
            '/v1/customers',
            new URLSearchParams({
              email: request.email,
              name: request.name,
              'metadata[accountId]': request.accountId,
            }),
            // A retry within Stripe's day of keys gives the same customer; other contact
            // details are another request, not a refused one.
            `customer:${request.accountId}:${createHash('sha256').update(`${request.email}\n${request.name}`).digest('hex').slice(0, 16)}`,
          ),
        );
        customer = created.id;
      }
      // The return address carries our own token, read back from the customer's sessions.
      const token = randomBytes(16).toString('hex');
      const back = new URL(request.returnUrl);
      back.searchParams.set('setup', `${customer}.${token}`);
      const session = z.object({ url: z.string().nullable() }).parse(
        await requestStripe(
          'POST',
          '/v1/checkout/sessions',
          new URLSearchParams({
            mode: 'setup',
            currency: 'usd',
            customer,
            client_reference_id: token,
            success_url: back.toString(),
            cancel_url: request.returnUrl,
            'metadata[accountId]': request.accountId,
            'setup_intent_data[metadata][accountId]': request.accountId,
          }),
        ),
      );
      if (!session.url) throw new Error('Stripe gave no page for the card.');
      return { url: session.url, setupRef: `${customer}.${token}` };
    },
    async readCardSetup(setupRef, accountId) {
      const [customer = '', token = ''] = setupRef.split('.');
      if (!/^cus_[A-Za-z0-9]+$/u.test(customer) || !/^[0-9a-f]{32}$/u.test(token)) return null;
      // A customer of another account is not this account's card, whatever the token.
      const owner = z
        .object({ metadata: z.record(z.string(), z.string()).catch({}) })
        .parse(await requestStripe('GET', `/v1/customers/${encodeURIComponent(customer)}`));
      if (owner.metadata['accountId'] !== accountId) return null;
      const query = new URLSearchParams({ customer, status: 'complete', limit: '20' });
      query.append('expand[]', 'data.setup_intent.payment_method');
      const sessions = STRIPE_SETUP_SESSIONS.parse(
        await requestStripe('GET', `/v1/checkout/sessions?${query.toString()}`),
      );
      const session = sessions.data.find((one) => one.client_reference_id === token);
      const method = session?.setup_intent?.payment_method;
      if (session?.setup_intent?.status !== 'succeeded' || !method?.card) return null;
      const card: SavedCard = {
        customerRef: customer,
        methodRef: method.id,
        brand: method.card.brand,
        last4: method.card.last4,
        expMonth: method.card.exp_month,
        expYear: method.card.exp_year,
      };
      return card;
    },
    async chargeCard(request) {
      try {
        const intent = STRIPE_INTENT.parse(
          await requestStripe(
            'POST',
            '/v1/payment_intents',
            new URLSearchParams({
              amount: String(request.amountCents),
              currency: request.currency.toLowerCase(),
              customer: request.customerRef,
              payment_method: request.methodRef,
              off_session: 'true',
              confirm: 'true',
              description: request.description,
              'metadata[idempotencyKey]': request.idempotencyKey,
            }),
            request.idempotencyKey,
          ),
        );
        return readIntentCharge(intent);
      } catch (error) {
        const refused = readCardErrorCharge(error, request.idempotencyKey);
        if (refused) return refused;
        throw error;
      }
    },
    async readWebhookCharge(headers, body) {
      if (
        !options.webhookSecret ||
        !verifyStripeSignature(options.webhookSecret, body, headers.get('stripe-signature'))
      ) {
        return null;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        return null;
      }
      const event = STRIPE_BILLING_EVENT.safeParse(parsed);
      if (!event.success || !BILLING_EVENTS.has(event.data.type)) return null;
      // The body is only a hint: the payment is read back from Stripe.
      const intent = await readIntent(event.data.data.object.id);
      return { ref: intent.id, charge: readIntentCharge(intent) };
    },
  };
}
