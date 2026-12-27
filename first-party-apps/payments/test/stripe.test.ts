// The Stripe app against a fake Stripe (P5-06): keys checked by prefix and by Stripe, the
// store's endpoint created, a Checkout Session with the order's amount and our references,
// its states read back, refunds, and the `stripe-signature` check.
import { signWebhookBody } from '@zkzok/app-sdk/payments';
import { describe, expect, it } from 'vitest';
import { createStripeConnector, verifyStripeSignature } from '../src/stripe.ts';
import { PAYMENT_REQUEST, createProviderFake, type FakeRequest } from './provider-fake.ts';

const SECRET = 'sk_test_FAKE51abcdefghijKLMNOP';
const PUBLISHABLE = 'pk_test_FAKE51abcdefghijKLMNOP';
const ENDPOINT_SECRET = 'whsec_store_secret';

/**
 * A fake Stripe keeping one session and its refunds.
 *
 * @returns Its fetch, requests, and the session to change.
 */
function createStripeFake() {
  const session: Record<string, unknown> = {
    id: 'cs_test_1',
    url: 'https://checkout.stripe.com/c/pay/cs_test_1',
    status: 'open',
    payment_status: 'unpaid',
    amount_total: 52_000,
    currency: 'jod',
    metadata: PAYMENT_REQUEST.metadata,
    payment_intent: null,
  };
  const authorized = (request: FakeRequest) =>
    request.headers.get('authorization') === `Bearer ${SECRET}`;
  const fake = createProviderFake({
    'GET /v1/checkout/sessions': (request) =>
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
      authorized(request) ? { status: 200, json: { data: [] } } : { status: 401, json: {} },
    'POST /v1/checkout/sessions': () => ({ status: 200, json: session }),
    'GET /v1/checkout/sessions/:id': () => ({ status: 200, json: session }),
    'POST /v1/checkout/sessions/:id/expire': () => {
      session['status'] = 'expired';
      return { status: 200, json: session };
    },
    'POST /v1/refunds': () => ({
      status: 200,
      json: { id: 're_1', amount: 10_000, status: 'pending' },
    }),
    'GET /v1/refunds/:id': () => ({
      status: 200,
      json: { id: 're_1', amount: 10_000, status: 'succeeded' },
    }),
    'POST /v1/webhook_endpoints': () => ({
      status: 200,
      json: { id: 'we_1', secret: ENDPOINT_SECRET },
    }),
    'DELETE /v1/webhook_endpoints/:id': () => ({ status: 200, json: { deleted: true } }),
  });
  return { ...fake, session };
}

/**
 * Builds the connector and its provider over a fake Stripe.
 *
 * @returns The connector, provider and fake.
 */
function connectStripe() {
  const fake = createStripeFake();
  const connector = createStripeConnector({ apiUrl: 'https://stripe.test', fetch: fake.fetch });
  const provider = connector.createProvider({
    mode: 'test',
    credentials: { publishableKey: PUBLISHABLE, secretKey: SECRET },
    webhook: { id: 'we_1', secret: ENDPOINT_SECRET },
    webhookUrl: 'https://api.zkzok.test/payments/v1/webhooks/stripe/s',
  });
  return { fake, connector, provider };
}

describe('connecting Stripe', () => {
  it('tells keys of the other mode, malformed and refused keys apart', async () => {
    const { connector } = connectStripe();
    const check = (secretKey: string, mode: 'test' | 'live', publishableKey = PUBLISHABLE) =>
      connector.checkCredentials({ publishableKey, secretKey }, mode);
    expect(await check(SECRET, 'test')).toBeNull();
    expect(await check(SECRET, 'live')).toBe('modeMismatch');
    expect(await check('sk_live_FAKE51abcdefghijKLMNOP', 'test')).toBe('modeMismatch');
    expect(await check('nonsense', 'test')).toBe('invalid');
    expect(await check(SECRET, 'test', 'sk_test_FAKE51abcdefghijKLMNOP')).toBe('invalid');
    // A key of the right shape that Stripe refuses.
    expect(await check('rk_test_FAKE51abcdefghijWRONG', 'test')).toBe('invalid');
  });

  it('creates the store’s endpoint for the events it handles, and removes it', async () => {
    const { connector, fake } = connectStripe();
    const url = 'https://api.zkzok.test/payments/v1/webhooks/stripe/s';
    expect(await connector.registerWebhook({ secretKey: SECRET }, 'test', url)).toEqual({
      id: 'we_1',
      secret: ENDPOINT_SECRET,
    });
    const form = new URLSearchParams(fake.requests.at(-1)?.body);
    expect(form.get('url')).toBe(url);
    expect([...form.entries()].filter(([key]) => key.startsWith('enabled_events'))).toHaveLength(7);
    await connector.removeWebhook({ secretKey: SECRET }, 'test', 'we_1');
    expect(fake.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      path: '/v1/webhook_endpoints/we_1',
    });
  });
});

describe('paying with Stripe', () => {
  it('opens a Checkout Session for the order’s amount, keyed and referenced', async () => {
    const { provider, fake } = connectStripe();
    const started = await provider.createPayment({
      ...PAYMENT_REQUEST,
      amount: 52_000,
      currency: 'JOD',
    });
    expect(started.entry).toEqual({
      kind: 'redirect',
      url: 'https://checkout.stripe.com/c/pay/cs_test_1',
    });
    expect(started.payment).toMatchObject({
      id: 'cs_test_1',
      status: 'requiresPaymentMethod',
      amount: 52_000,
      currency: 'JOD',
    });
    const sent = fake.requests.at(-1);
    expect(sent?.headers.get('idempotency-key')).toBe('order:1');
    const form = new URLSearchParams(sent?.body);
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('52000');
    expect(form.get('line_items[0][price_data][currency]')).toBe('jod');
    expect(form.get('metadata[paymentId]')).toBe(PAYMENT_REQUEST.metadata.paymentId);
    expect(form.get('payment_intent_data[metadata][storeId]')).toBe(
      PAYMENT_REQUEST.metadata.storeId,
    );
    expect(form.get('success_url')).toBe(PAYMENT_REQUEST.returnUrl);
    // Three-decimal currencies only in whole tens (Stripe's rule).
    await expect(
      provider.createPayment({ ...PAYMENT_REQUEST, amount: 52_005, currency: 'JOD' }),
    ).rejects.toThrow();
  });

  it('reads the session’s states, expires an open one, and refunds its payment', async () => {
    const { provider, fake } = connectStripe();
    fake.session['status'] = 'complete';
    expect((await provider.retrievePayment('cs_test_1')).status).toBe('requiresAction');
    fake.session['payment_status'] = 'paid';
    fake.session['payment_intent'] = { id: 'pi_1', last_payment_error: null };
    expect(await provider.retrievePayment('cs_test_1')).toMatchObject({
      status: 'succeeded',
      metadata: PAYMENT_REQUEST.metadata,
    });
    expect(await provider.refundPayment('cs_test_1', 10_000, 'refund:1')).toEqual({
      id: 're_1',
      status: 'pending',
      amount: 10_000,
    });
    const refund = new URLSearchParams(fake.requests.at(-1)?.body);
    expect(refund.get('payment_intent')).toBe('pi_1');
    expect(refund.get('metadata[sessionId]')).toBe('cs_test_1');
    expect(fake.requests.at(-1)?.headers.get('idempotency-key')).toBe('refund:1');
    expect((await provider.retrieveRefund('re_1')).status).toBe('succeeded');
    fake.session['status'] = 'open';
    expect((await provider.voidPayment('cs_test_1', 'void:1')).status).toBe('canceled');
  });
});

describe('Stripe’s webhooks', () => {
  it('holds only with the endpoint’s secret, recently signed', async () => {
    const { provider } = connectStripe();
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'checkout.session.completed',
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's events.
      data: { object: { id: 'cs_test_1', metadata: PAYMENT_REQUEST.metadata } },
    });
    const signed = (secret: string, at = new Date()) =>
      new Headers({ 'stripe-signature': signWebhookBody(secret, body, at) });
    expect(await provider.verifyWebhook(signed(ENDPOINT_SECRET), body)).toMatchObject({
      eventId: 'evt_1',
      paymentRef: 'cs_test_1',
      refundRef: null,
    });
    expect(await provider.verifyWebhook(signed('whsec_other'), body)).toBeNull();
    expect(
      await provider.verifyWebhook(signed(ENDPOINT_SECRET, new Date(Date.now() - 600_000)), body),
    ).toBeNull();
    expect(await provider.verifyWebhook(new Headers(), body)).toBeNull();
  });

  it('names a refund’s session, and takes any of several signatures', async () => {
    const { provider } = connectStripe();
    const body = JSON.stringify({
      id: 'evt_2',
      type: 'refund.updated',
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's events.
      data: { object: { id: 're_1', metadata: { sessionId: 'cs_test_1' } } },
    });
    const now = new Date();
    const genuine = signWebhookBody(ENDPOINT_SECRET, body, now);
    const stale = signWebhookBody('whsec_rolled', body, now).split(',')[1] ?? '';
    const header = `${genuine},${stale}`;
    expect(verifyStripeSignature(ENDPOINT_SECRET, body, header, now)).toBe(true);
    expect(
      await provider.verifyWebhook(new Headers({ 'stripe-signature': header }), body),
    ).toMatchObject({ paymentRef: 'cs_test_1', refundRef: 're_1' });
  });
});
