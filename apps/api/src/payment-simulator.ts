/**
 * The payment simulator (P5-05, ADR-0030): a provider served by this API for development
 * and tests, only with `PAYMENT_SIMULATOR`, never in production. It has the provider's API
 * (key, idempotency keys), its card fields and page (forms, no JavaScript), a bank check
 * (screen 147) and signed webhooks. Test cards: 4242 4242 4242 4242 is approved,
 * 4000 0000 0000 0002 is declined, 4000 0000 0000 3220 asks for the bank's code (000000
 * fails it, any other six digits pass).
 * @module api
 */
import {
  signWebhookBody,
  type ProviderPayment,
  type ProviderRefund,
} from '@zkzok/app-sdk/payments';
import { encodeHtmlEntities } from '@zkzok/core/mail';
import { addFormBodyParser } from './form-body.ts';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Where the simulator keeps its payments: Valkey in the API, a map in tests. */
export interface PaymentSimulatorStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

/** What the simulator's routes need. */
export interface PaymentSimulatorDependencies {
  readonly store: PaymentSimulatorStore;
  readonly apiKey: string;
  readonly webhookSecret: string;
  /** Sends a signed webhook to a store's app endpoint (`/payments/v1/webhooks/:account/:storeId`). */
  readonly deliverWebhook: (
    account: string,
    storeId: string,
    body: string,
    signature: string,
  ) => Promise<void>;
}

/** A payment as the simulator keeps it. */
interface SimulatedPayment extends ProviderPayment {
  readonly account: string;
  readonly clientSecret: string;
  readonly returnUrl: string;
  readonly refunded: number;
}

/** Where the simulator's routes are. */
const BASE = '/payment-simulator';

/** The test cards. */
const APPROVED_CARD = '4242424242424242';
const DECLINED_CARD = '4000000000000002';
const CHALLENGE_CARD = '4000000000003220';

const CREATE_BODY = z.object({
  account: z.enum(['stripe', 'paypal', 'tap']),
  amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  currency: z.string().regex(/^[A-Z]{3}$/u),
  metadata: z.record(z.string(), z.string().max(100)),
  returnUrl: z.url({ protocol: /^https?$/u }),
  entry: z.enum(['fields', 'redirect']),
});
const REFUND_BODY = z.object({ amount: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) });
const ID_PARAMS = z.object({ id: z.string().regex(/^(pay|re)_sim_[0-9a-f]{24}$/u) });
const PAGE_PARAMS = z.object({
  mode: z.enum(['fields', 'checkout']),
  id: z.string().regex(/^pay_sim_[0-9a-f]{24}$/u),
});
const CARD_FORM = z.object({
  secret: z.string().max(100),
  number: z.string().max(40),
  expiry: z.string().max(10),
  cvc: z.string().max(10),
  name: z.string().max(100).optional(),
});
const CHALLENGE_FORM = z.object({
  secret: z.string().max(100),
  mode: z.enum(['fields', 'checkout']),
  code: z.string().max(10).optional(),
  cancel: z.string().optional(),
});

/**
 * Makes a simulator id.
 *
 * @param prefix - `pay` or `re`.
 * @returns The id.
 */
function createSimulatorId(prefix: 'pay' | 're' | 'evt'): string {
  return `${prefix}_sim_${randomBytes(12).toString('hex')}`;
}

/**
 * Compares two secrets in constant time.
 *
 * @param given - What was sent.
 * @param expected - The secret.
 * @returns True when equal.
 */
function isSameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Tells whether an expiry like `12/34` is a month still to come.
 *
 * @param expiry - What was typed.
 * @param now - The moment.
 * @returns True when valid and not past.
 */
export function isCardExpiryValid(expiry: string, now: Date = new Date()): boolean {
  const match = /^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/u.exec(expiry.trim());
  if (!match) return false;
  const year = 2000 + Number(match[2]);
  const month = Number(match[1]);
  return (
    year > now.getUTCFullYear() || (year === now.getUTCFullYear() && month >= now.getUTCMonth() + 1)
  );
}

/**
 * Renders a simulator page: plain HTML, no script, styled like a bank's or provider's form.
 *
 * @param title - The heading.
 * @param body - The page's content (already encoded).
 * @returns The page.
 */
function renderSimulatorPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;padding:12px;color:#111}
label{display:block;font-size:13px;margin:8px 0 4px}input{width:100%;box-sizing:border-box;padding:8px;border:1px solid #ccc;border-radius:6px;font:inherit}
.row{display:flex;gap:8px}.row>div{flex:1}.error{color:#b42318;font-size:13px;margin:6px 0}
button{margin-top:12px;padding:8px 14px;border-radius:6px;border:0;background:#111;color:#fff;font:inherit}
button.link{background:none;color:#111;text-decoration:underline}</style></head>
<body><h1 style="font-size:16px;margin:0 0 8px">${title}</h1>${body}</body></html>`;
}

/**
 * Formats an amount in minor units in its currency's own decimals (3 for the dinar, 2 for the
 * dollar), as a provider's page shows it.
 *
 * @param amount - The amount in minor units.
 * @param currency - The ISO currency.
 * @returns The amount, e.g. `JOD 52.000`.
 */
export function formatSimulatorAmount(amount: number, currency: string): string {
  const format = new Intl.NumberFormat('en', {
    style: 'currency',
    currency,
    currencyDisplay: 'code',
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amount / 10 ** digits);
}

/**
 * Renders the card form.
 *
 * @param payment - The payment.
 * @param error - A problem to show under the fields.
 * @returns The form's HTML.
 */
function renderCardForm(payment: SimulatedPayment, error: string | null): string {
  const secret = encodeHtmlEntities(payment.clientSecret);
  return `<form method="post">
<input type="hidden" name="secret" value="${secret}">
<label for="number">Card number</label><input id="number" name="number" inputmode="numeric" autocomplete="cc-number" required>
${error ? `<p class="error" role="alert">${encodeHtmlEntities(error)}</p>` : ''}
<div class="row"><div><label for="expiry">MM / YY</label><input id="expiry" name="expiry" autocomplete="cc-exp" required></div>
<div><label for="cvc">Security code</label><input id="cvc" name="cvc" inputmode="numeric" autocomplete="cc-csc" required></div></div>
<label for="name">Name on card</label><input id="name" name="name" autocomplete="cc-name">
<button type="submit">Pay ${encodeHtmlEntities(formatSimulatorAmount(payment.amount, payment.currency))}</button>
</form>`;
}

/**
 * Renders the bank's check (screen 147).
 *
 * @param payment - The payment.
 * @param error - A problem to show.
 * @param mode - Framed fields or the provider's page.
 * @returns The form's HTML.
 */
function renderBankCheck(
  payment: SimulatedPayment,
  error: string | null,
  mode: 'fields' | 'checkout',
): string {
  return `<p>Enter the 6-digit code we sent by SMS to approve this payment.</p>
<form method="post" action="${BASE}/challenge/${payment.id}">
<input type="hidden" name="secret" value="${encodeHtmlEntities(payment.clientSecret)}">
<input type="hidden" name="mode" value="${mode}">
<label for="code">Code</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code">
${error ? `<p class="error" role="alert">${encodeHtmlEntities(error)}</p>` : ''}
<button type="submit">Confirm payment</button>
<button type="submit" class="link" name="cancel" value="1">Cancel payment</button>
</form>`;
}

/**
 * Lets the simulator's pages be framed by a store's checkout and post back to it.
 *
 * @param reply - The reply.
 * @param payment - The payment (its return address's origin may receive the form's redirect).
 * @returns The reply, typed as HTML.
 */
function buildPageReply(reply: FastifyReply, payment: SimulatedPayment): FastifyReply {
  reply.removeHeader('x-frame-options');
  return reply
    .header(
      'content-security-policy',
      `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${new URL(payment.returnUrl).origin}; frame-ancestors *`,
    )
    .type('text/html; charset=utf-8');
}

/**
 * Registers the simulator's routes under `/payment-simulator`.
 *
 * @param app - The Fastify instance.
 * @param deps - Its store, key, webhook secret and webhook sender.
 * @returns Nothing; the routes are added to `app`.
 * @see createSimulatedPaymentProvider - the adapter that calls it.
 */
export function registerPaymentSimulatorRoutes(
  app: FastifyInstance,
  deps: PaymentSimulatorDependencies,
): void {
  const readPayment = async (id: string): Promise<SimulatedPayment | null> => {
    const text = await deps.store.read(`payment:${id}`);
    return text ? (JSON.parse(text) as SimulatedPayment) : null;
  };
  const savePayment = (payment: SimulatedPayment) =>
    deps.store.write(`payment:${payment.id}`, JSON.stringify(payment));
  const describePayment = (payment: SimulatedPayment): ProviderPayment => ({
    id: payment.id,
    status: payment.status,
    amount: payment.amount,
    currency: payment.currency,
    failureCode: payment.failureCode,
    metadata: payment.metadata,
  });
  const notify = async (payment: SimulatedPayment, type: string, refundRef: string | null) => {
    const body = JSON.stringify({
      id: createSimulatorId('evt'),
      type,
      paymentRef: payment.id,
      refundRef,
      metadata: payment.metadata,
    });
    await deps.deliverWebhook(
      payment.account,
      payment.metadata['storeId'] ?? '',
      body,
      signWebhookBody(deps.webhookSecret, body),
    );
  };
  const updatePayment = async (
    payment: SimulatedPayment,
    status: ProviderPayment['status'],
    failureCode: string | null,
  ): Promise<SimulatedPayment> => {
    const changed = { ...payment, status, failureCode };
    await savePayment(changed);
    const type =
      status === 'succeeded'
        ? 'payment.succeeded'
        : status === 'requiresAction'
          ? 'payment.actionRequired'
          : status === 'canceled'
            ? 'payment.canceled'
            : 'payment.failed';
    await notify(changed, type, null);
    return changed;
  };

  void app.register((scope, _options, done) => {
    // The page's form posts as a browser does; only these routes read forms.
    addFormBodyParser(scope);
    // The API: a key on every call, idempotency keys on what moves money.
    scope.addHook('onRequest', async (request, reply) => {
      if (!request.url.startsWith(`${BASE}/v1/`)) return;
      const key = /^Bearer (.+)$/u.exec(request.headers.authorization ?? '')?.[1] ?? '';
      if (!isSameSecret(key, deps.apiKey)) {
        await reply.code(401).send({ error: { code: 'unauthorized' } });
      }
    });
    scope.post(`${BASE}/v1/payments`, async (request, reply) => {
      const body = CREATE_BODY.safeParse(request.body);
      const key = request.headers['idempotency-key'];
      if (!body.success || typeof key !== 'string' || key.length > 200) {
        return reply.code(400).send({ error: { code: 'invalid_request' } });
      }
      const known = await deps.store.read(`idempotency:${key}`);
      const existing = known ? await readPayment(known) : null;
      if (existing) {
        return { payment: describePayment(existing), clientSecret: existing.clientSecret };
      }
      const payment: SimulatedPayment = {
        id: createSimulatorId('pay'),
        status: 'requiresPaymentMethod',
        amount: body.data.amount,
        currency: body.data.currency,
        failureCode: null,
        metadata: body.data.metadata,
        account: body.data.account,
        clientSecret: `cs_${randomBytes(16).toString('hex')}`,
        returnUrl: body.data.returnUrl,
        refunded: 0,
      };
      await savePayment(payment);
      await deps.store.write(`idempotency:${key}`, payment.id);
      return { payment: describePayment(payment), clientSecret: payment.clientSecret };
    });
    scope.get(`${BASE}/v1/payments/:id`, async (request, reply) => {
      const params = ID_PARAMS.safeParse(request.params);
      const payment = params.success ? await readPayment(params.data.id) : null;
      if (!payment) return reply.code(404).send({ error: { code: 'not_found' } });
      return describePayment(payment);
    });
    scope.post(`${BASE}/v1/payments/:id/:operation`, async (request, reply) => {
      const params = ID_PARAMS.extend({
        operation: z.enum(['capture', 'void', 'refunds']),
      }).safeParse(request.params);
      const payment = params.success ? await readPayment(params.data.id) : null;
      if (!params.success || !payment)
        return reply.code(404).send({ error: { code: 'not_found' } });
      // Captured at once (P5-05): capture answers the payment; void only before it succeeded.
      if (params.data.operation === 'capture') return describePayment(payment);
      if (params.data.operation === 'void') {
        if (payment.status === 'succeeded')
          return reply.code(409).send({ error: { code: 'captured' } });
        return describePayment(await updatePayment(payment, 'canceled', null));
      }
      const body = REFUND_BODY.safeParse(request.body);
      const key = request.headers['idempotency-key'];
      if (!body.success || typeof key !== 'string' || key.length > 200) {
        return reply.code(400).send({ error: { code: 'invalid_request' } });
      }
      const known = await deps.store.read(`idempotency:${key}`);
      if (known) {
        const text = await deps.store.read(`refund:${known}`);
        if (text) return JSON.parse(text) as ProviderRefund;
      }
      const allowed =
        payment.status === 'succeeded' && body.data.amount <= payment.amount - payment.refunded;
      const refund: ProviderRefund = {
        id: createSimulatorId('re'),
        status: allowed ? 'succeeded' : 'failed',
        amount: body.data.amount,
      };
      await deps.store.write(`refund:${refund.id}`, JSON.stringify(refund));
      await deps.store.write(`idempotency:${key}`, refund.id);
      if (allowed) await savePayment({ ...payment, refunded: payment.refunded + refund.amount });
      // The answer says pending; the result comes by webhook, as with real providers.
      setTimeout(() => {
        void notify(payment, allowed ? 'refund.succeeded' : 'refund.failed', refund.id).catch(
          () => undefined,
        );
      }, 50);
      return { ...refund, status: 'pending' };
    });
    scope.get(`${BASE}/v1/refunds/:id`, async (request, reply) => {
      const params = ID_PARAMS.safeParse(request.params);
      const text = params.success ? await deps.store.read(`refund:${params.data.id}`) : null;
      if (!text) return reply.code(404).send({ error: { code: 'not_found' } });
      return JSON.parse(text) as ProviderRefund;
    });

    // The shopper's pages: the fields (framed in the checkout) and the provider's own page.
    const readPagePayment = async (params: unknown, secret: unknown) => {
      const parsed = PAGE_PARAMS.safeParse(params);
      const payment = parsed.success ? await readPayment(parsed.data.id) : null;
      if (!parsed.success || !payment || typeof secret !== 'string') return null;
      return isSameSecret(secret, payment.clientSecret)
        ? { mode: parsed.data.mode, payment }
        : null;
    };
    const renderPaymentState = (
      reply: FastifyReply,
      mode: 'fields' | 'checkout',
      payment: SimulatedPayment,
      error: string | null,
    ) => {
      const page = buildPageReply(reply, payment);
      if (payment.status === 'succeeded') {
        if (mode === 'checkout') return page.redirect(payment.returnUrl, 303);
        return page.send(
          renderSimulatorPage('Payment approved', '<p>You can close this window.</p>'),
        );
      }
      if (payment.status === 'requiresAction') {
        return page.send(
          renderSimulatorPage(
            'Your bank · Confirm it’s you',
            renderBankCheck(payment, error, mode),
          ),
        );
      }
      if (payment.status === 'canceled' || payment.status === 'failed') {
        return mode === 'checkout'
          ? page.redirect(payment.returnUrl, 303)
          : page.send(
              renderSimulatorPage('Payment not completed', '<p>Choose another way to pay.</p>'),
            );
      }
      const problem =
        error ??
        (payment.failureCode === null
          ? null
          : payment.failureCode.startsWith('authentication')
            ? 'Your bank did not confirm the payment. Try again or use another card.'
            : 'Declined by the card issuer. Check the number or use another card.');
      const back =
        mode === 'checkout'
          ? `<p><a href="${encodeHtmlEntities(payment.returnUrl)}">Return to the store</a></p>`
          : '';
      return page.send(
        renderSimulatorPage('Card details', renderCardForm(payment, problem) + back),
      );
    };
    scope.get(`${BASE}/:mode/:id`, async (request, reply) => {
      const found = await readPagePayment(
        request.params,
        (request.query as { secret?: unknown }).secret,
      );
      if (!found) return reply.code(404).send({ error: { code: 'not_found' } });
      return renderPaymentState(reply, found.mode, found.payment, null);
    });
    scope.post(`${BASE}/:mode/:id`, async (request, reply) => {
      const form = CARD_FORM.safeParse(request.body);
      const found = form.success ? await readPagePayment(request.params, form.data.secret) : null;
      if (!form.success || !found) return reply.code(404).send({ error: { code: 'not_found' } });
      const { mode } = found;
      let { payment } = found;
      if (payment.status !== 'requiresPaymentMethod') {
        return renderPaymentState(reply, mode, payment, null);
      }
      const number = form.data.number.replace(/\s+/gu, '');
      if (
        !/^\d{12,19}$/u.test(number) ||
        !isCardExpiryValid(form.data.expiry) ||
        !/^\d{3,4}$/u.test(form.data.cvc)
      ) {
        return renderPaymentState(
          reply,
          mode,
          payment,
          'Check the card number, expiry and security code.',
        );
      }
      if (number === APPROVED_CARD) payment = await updatePayment(payment, 'succeeded', null);
      else if (number === CHALLENGE_CARD)
        payment = await updatePayment(payment, 'requiresAction', null);
      else {
        // Declined: the payment waits for another card, its reason kept (as providers do).
        payment = await updatePayment(
          payment,
          'requiresPaymentMethod',
          number === DECLINED_CARD ? 'card_declined' : 'card_not_supported',
        );
        return renderPaymentState(reply, mode, payment, null);
      }
      return renderPaymentState(reply, mode, payment, null);
    });
    scope.post(`${BASE}/challenge/:id`, async (request, reply) => {
      const form = CHALLENGE_FORM.safeParse(request.body);
      const params = ID_PARAMS.safeParse(request.params);
      const payment = params.success && form.success ? await readPayment(params.data.id) : null;
      if (!form.success || !payment || !isSameSecret(form.data.secret, payment.clientSecret)) {
        return reply.code(404).send({ error: { code: 'not_found' } });
      }
      const { mode } = form.data;
      if (payment.status !== 'requiresAction')
        return renderPaymentState(reply, mode, payment, null);
      if (form.data.cancel) {
        return renderPaymentState(
          reply,
          mode,
          await updatePayment(payment, 'requiresPaymentMethod', 'authentication_canceled'),
          null,
        );
      }
      const code = form.data.code ?? '';
      if (!/^\d{6}$/u.test(code))
        return renderPaymentState(reply, mode, payment, 'Enter the 6-digit code.');
      const settled =
        code === '000000'
          ? await updatePayment(payment, 'requiresPaymentMethod', 'authentication_failed')
          : await updatePayment(payment, 'succeeded', null);
      return renderPaymentState(reply, mode, settled, null);
    });
    done();
  });
}
