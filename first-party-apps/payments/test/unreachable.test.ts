// The adapters when their provider cannot be reached or fails (P5-06): keys are not judged
// (`unreachable`, so nothing is saved), a webhook whose check cannot run is answered with an
// error so the provider sends it again, and a provider's refusal of a capture or charge is
// not mistaken for a payment.
import { signWebhookBody } from '@zkzok/app-sdk/payments';
import { describe, expect, it } from 'vitest';
import { createPayPalConnector } from '../src/paypal.ts';
import { createStripeConnector } from '../src/stripe.ts';
import { createTapConnector } from '../src/tap.ts';
import { PAYMENT_REQUEST, createProviderFake } from './provider-fake.ts';

const CONNECTION = {
  mode: 'test' as const,
  credentials: {
    publishableKey: 'pk_test_FAKEdownProvider01',
    secretKey: 'sk_test_FAKEdownProvider01',
    clientId: 'client',
    clientSecret: 'secret',
  },
  webhook: { id: 'we_1', secret: 'whsec_down' },
  webhookUrl: 'https://api.zkzok.test/payments/v1/webhooks/x/s',
};

// A provider that never answers.
const downFetch: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));

/** A provider that answers every call with a server error. */
const BROKEN = createProviderFake({
  'GET /v1/checkout/sessions': () => ({ status: 503 }),
  'POST /v1/oauth2/token': () => ({ status: 200, json: { access_token: 't', expires_in: 3600 } }),
  'POST /v1/notifications/verify-webhook-signature': () => ({ status: 503 }),
  'GET /v2/charges/:id': () => ({ status: 503 }),
});

describe('a provider that cannot be reached', () => {
  it('leaves the keys unjudged for each app', async () => {
    const options = { fetch: downFetch };
    expect(
      await createStripeConnector(options).checkCredentials(CONNECTION.credentials, 'test'),
    ).toBe('unreachable');
    expect(await createTapConnector(options).checkCredentials(CONNECTION.credentials, 'test')).toBe(
      'unreachable',
    );
    expect(
      await createPayPalConnector(options).checkCredentials(CONNECTION.credentials, 'test'),
    ).toBe('unreachable');
    expect(
      await createStripeConnector({ fetch: BROKEN.fetch }).checkCredentials(
        CONNECTION.credentials,
        'test',
      ),
    ).toBe('unreachable');
  });

  it('answers a webhook it cannot check with an error, so the provider sends it again', async () => {
    const paypal = createPayPalConnector({
      apiUrls: { test: 'https://paypal.test', live: 'https://paypal.test' },
      fetch: BROKEN.fetch,
    }).createProvider(CONNECTION);
    const headers = new Headers({
      'paypal-auth-algo': 'a',
      'paypal-cert-url': 'b',
      'paypal-transmission-id': 'c',
      'paypal-transmission-sig': 'd',
      'paypal-transmission-time': 'e',
    });
    await expect(
      paypal.verifyWebhook(headers, '{"id":"WH-1","event_type":"X","resource":{"id":"O-1"}}'),
    ).rejects.toThrow();
    const tap = createTapConnector({
      apiUrl: 'https://tap.test',
      fetch: BROKEN.fetch,
    }).createProvider(CONNECTION);
    await expect(tap.verifyWebhook(new Headers(), '{"id":"chg_TS0001abc"}')).rejects.toThrow();
  });

  it('refuses a payment the provider gives no page for, and a body that is not an event', async () => {
    const noPage = createProviderFake({
      'POST /v1/checkout/sessions': () => ({
        status: 200,
        json: {
          id: 'cs_1',
          url: null,
          status: 'open',
          payment_status: 'unpaid',
          amount_total: 2000,
          currency: 'usd',
          metadata: {},
        },
      }),
    });
    const stripe = createStripeConnector({
      apiUrl: 'https://stripe.test',
      fetch: noPage.fetch,
    }).createProvider(CONNECTION);
    await expect(
      stripe.createPayment({ ...PAYMENT_REQUEST, amount: 2000, currency: 'USD' }),
    ).rejects.toThrow();
    const body = 'not json';
    const header = new Headers({ 'stripe-signature': signWebhookBody('whsec_down', body) });
    expect(await stripe.verifyWebhook(header, body)).toBeNull();
  });
});
