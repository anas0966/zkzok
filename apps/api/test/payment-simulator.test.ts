// The payment simulator and the webhook route (P5-05, ADR-0030), through Fastify's inject: the
// adapter talks to it as to a provider; the card form approves, declines, and asks for the
// bank's code; refunds settle by webhook; the API wants its key; webhooks need a signature.
import { createPaymentSimulatorKeys, createSimulatedPaymentProvider } from '@zkzok/core/payments';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { formatSimulatorAmount, isCardExpiryValid } from '../src/payment-simulator.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent', PAYMENT_SIMULATOR: 'true' });
const keys = createPaymentSimulatorKeys('a-test-secret-of-at-least-32-characters!!');
const saved = new Map<string, string>();
const STORE_ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const webhooks: { account: string; storeId: string; body: string; signature: string }[] = [];
const handled: string[] = [];
const app = buildServer({
  config,
  probes: {},
  paymentSimulator: {
    ...keys,
    store: {
      read: (key) => Promise.resolve(saved.get(key) ?? null),
      write: (key, value) => {
        saved.set(key, value);
        return Promise.resolve();
      },
    },
    deliverWebhook: (account, storeId, body, signature) => {
      webhooks.push({ account, storeId, body, signature });
      return Promise.resolve();
    },
  },
  appWebhooks: {
    payments: {
      handleWebhook: async (appId, storeId, headers, body) => {
        const { PaymentError } = await import('@zkzok/core/payments');
        if (appId !== 'stripe' || storeId !== STORE_ID) throw new PaymentError('NOT_FOUND');
        const event = await provider.verifyWebhook(headers, body);
        if (!event) throw new PaymentError('INVALID_SIGNATURE');
        handled.push(event.type);
        return 'handled';
      },
    },
  },
});

afterAll(async () => {
  await app.close();
});

/**
 * `fetch` over the test server, for the adapter.
 *
 * @param url - The address.
 * @param init - The request.
 * @returns The response.
 */
async function fetchFromServer(url: string | URL | Request, init?: RequestInit): Promise<Response> {
  const target = new URL(url instanceof Request ? url.url : url.toString());
  const answer = await app.inject({
    method: (init?.method ?? 'GET') as 'GET' | 'POST',
    url: `${target.pathname}${target.search}`,
    headers: Object.fromEntries(new Headers(init?.headers).entries()),
    ...(typeof init?.body === 'string' ? { payload: init.body } : {}),
  });
  return new Response(answer.body, {
    status: answer.statusCode,
    headers: answer.headers as HeadersInit,
  });
}

const provider = createSimulatedPaymentProvider({
  apiUrl: 'http://api.test/payment-simulator',
  publicUrl: 'http://pay.test/payment-simulator',
  account: 'stripe',
  ...keys,
  fetch: fetchFromServer,
});

/**
 * Starts a simulated payment.
 *
 * @param entry - Fields in the page, or the provider's page.
 * @param key - Its idempotency key.
 * @returns The payment's reference and its page's path and secret.
 */
async function startPayment(entry: 'fields' | 'redirect', key: string = crypto.randomUUID()) {
  const started = await provider.createPayment({
    amount: 12_800,
    currency: 'JOD',
    metadata: { storeId: STORE_ID, orderId: 'o', paymentId: 'p' },
    returnUrl: 'http://shop.localhost:4330/checkout/paid',
    entry,
    idempotencyKey: key,
    orderNumber: 1001,
    customer: { firstName: 'Rania', lastName: 'Odeh', email: null, phone: '+962791234567' },
  });
  const address = new URL(
    started.entry.kind === 'fields' ? started.entry.fieldsUrl : started.entry.url,
  );
  return {
    ref: started.payment.id,
    path: address.pathname,
    secret: address.searchParams.get('secret') ?? '',
    entry: started.entry,
  };
}

/**
 * Posts a form to the simulator, as a browser does.
 *
 * @param path - The address.
 * @param form - The fields.
 * @returns The response.
 */
function postSimulatorForm(path: string, form: Record<string, string>) {
  return app.inject({
    method: 'POST',
    url: path,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(form).toString(),
  });
}

const CARD = { expiry: '12/39', cvc: '123', name: 'Ahmad Saleh' };

describe('the payment simulator', () => {
  it('approves the test card, framed, and sends a signed webhook', async () => {
    const payment = await startPayment('fields');
    expect(payment.entry).toMatchObject({ kind: 'fields', origin: 'http://pay.test' });
    // The same key gives the same payment.
    expect((await startPayment('fields', 'same-key')).ref).toBe(
      (await startPayment('fields', 'same-key')).ref,
    );
    const page = await app.inject({ url: `${payment.path}?secret=${payment.secret}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Card number');
    expect(page.headers['x-frame-options']).toBeUndefined();
    expect(String(page.headers['content-security-policy'])).toContain('frame-ancestors *');
    expect((await app.inject({ url: `${payment.path}?secret=wrong` })).statusCode).toBe(404);

    const paid = await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4242 4242 4242 4242',
      ...CARD,
    });
    expect(paid.body).toContain('Payment approved');
    expect((await provider.retrievePayment(payment.ref)).status).toBe('succeeded');
    const webhook = webhooks.at(-1);
    const sent = await app.inject({
      method: 'POST',
      url: `/payments/v1/webhooks/${webhook?.account ?? ''}/${webhook?.storeId ?? ''}`,
      headers: {
        'content-type': 'application/json',
        'x-zkzok-signature': webhook?.signature ?? '',
      },
      payload: webhook?.body ?? '',
    });
    expect(sent.statusCode).toBe(200);
    expect(handled.at(-1)).toBe('payment.succeeded');
  });

  it('declines the declining card, keeping the payment for another card', async () => {
    const payment = await startPayment('fields');
    const declined = await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4000000000000002',
      ...CARD,
    });
    expect(declined.body).toContain('Declined by the card issuer');
    expect(await provider.retrievePayment(payment.ref)).toMatchObject({
      status: 'requiresPaymentMethod',
      failureCode: 'card_declined',
    });
    const invalid = await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4242',
      ...CARD,
    });
    expect(invalid.body).toContain('Check the card number');
    await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4242424242424242',
      ...CARD,
    });
    expect(await provider.retrievePayment(payment.ref)).toMatchObject({
      status: 'succeeded',
      failureCode: null,
    });
  });

  it('asks for the bank’s code: a wrong code fails it, the right one passes, on the provider’s page', async () => {
    const payment = await startPayment('redirect');
    const challenged = await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4000000000003220',
      ...CARD,
    });
    expect(challenged.body).toContain('Confirm it’s you');
    expect((await provider.retrievePayment(payment.ref)).status).toBe('requiresAction');
    const challengePath = `/payment-simulator/challenge/${payment.ref}`;
    const failed = await postSimulatorForm(challengePath, {
      secret: payment.secret,
      mode: 'checkout',
      code: '000000',
    });
    expect(failed.body).toContain('Your bank did not confirm');
    await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4000000000003220',
      ...CARD,
    });
    const passed = await postSimulatorForm(challengePath, {
      secret: payment.secret,
      mode: 'checkout',
      code: '481516',
    });
    expect(passed.statusCode).toBe(303);
    expect(passed.headers.location).toBe('http://shop.localhost:4330/checkout/paid');
  });

  it('refunds up to what was paid, settled by webhook', async () => {
    const payment = await startPayment('fields');
    await postSimulatorForm(payment.path, {
      secret: payment.secret,
      number: '4242424242424242',
      ...CARD,
    });
    const refund = await provider.refundPayment(payment.ref, 2_000, 'refund-1');
    expect(refund.status).toBe('pending');
    expect((await provider.refundPayment(payment.ref, 2_000, 'refund-1')).id).toBe(refund.id);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await provider.retrieveRefund(refund.id)).toMatchObject({ status: 'succeeded' });
    expect(webhooks.at(-1)?.body).toContain('refund.succeeded');
    const tooMuch = await provider.refundPayment(payment.ref, 20_000, 'refund-2');
    expect(await provider.retrieveRefund(tooMuch.id)).toMatchObject({ status: 'failed' });
  });

  it('wants its key, and checks expiries', async () => {
    const refused = await app.inject({
      method: 'GET',
      url: '/payment-simulator/v1/payments/pay_sim_000000000000000000000000',
    });
    expect(refused.statusCode).toBe(401);
    expect(isCardExpiryValid('12/39', new Date('2026-12-26'))).toBe(true);
    expect(isCardExpiryValid('11/26', new Date('2026-12-26'))).toBe(false);
    // The amount in its currency's own decimals: three for the dinar.
    expect(formatSimulatorAmount(52_000, 'JOD')).toMatch(/^JOD\s52\.000$/u);
    expect(formatSimulatorAmount(1_999, 'USD')).toMatch(/^USD\s19\.99$/u);
    expect(isCardExpiryValid('13/30')).toBe(false);
  });
});

describe('the webhook route', () => {
  it('refuses an unsigned webhook', async () => {
    const answer = await app.inject({
      method: 'POST',
      url: `/payments/v1/webhooks/stripe/${STORE_ID}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"id":"evt_x"}',
    });
    expect(answer.statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/payments/v1/webhooks/NO',
          headers: { 'content-type': 'application/json' },
          payload: '{}',
        })
      ).statusCode,
    ).toBe(404);
    // A store the app is not connected for, or an address that names no store.
    for (const url of [
      '/payments/v1/webhooks/paypal/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c',
      '/payments/v1/webhooks/stripe/not-a-store',
    ]) {
      const answer = await app.inject({
        method: 'POST',
        url,
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      });
      expect(answer.statusCode).toBe(404);
    }
  });

  it('is not served without the simulator flag', async () => {
    const plain = buildServer({
      config: readApiConfig({ ...process.env, LOG_LEVEL: 'silent', PAYMENT_SIMULATOR: 'false' }),
      probes: {},
    });
    expect(
      (await plain.inject({ url: '/payment-simulator/fields/pay_sim_000000000000000000000000' }))
        .statusCode,
    ).toBe(404);
    await plain.close();
  });
});
