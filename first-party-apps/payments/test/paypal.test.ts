// The PayPal app against a fake PayPal (P5-06): a client of the other mode told apart, an
// order in the currency's decimals with our references, approved then captured (once, by key),
// a declined capture, refunds, and webhooks checked by PayPal's own verification call.
import { describe, expect, it } from 'vitest';
import { createPayPalConnector } from '../src/paypal.ts';
import { PAYMENT_REQUEST, createProviderFake } from './provider-fake.ts';

const LIVE_URL = 'https://paypal-live.test';
const TEST_URL = 'https://paypal-sandbox.test';
const CLIENT = { clientId: 'AbC-sandbox-client', clientSecret: 'EFg-sandbox-secret' };
const SIGNATURE_HEADERS = {
  'paypal-auth-algo': 'SHA256withRSA',
  'paypal-cert-url': 'https://api.paypal.com/certs/1',
  'paypal-transmission-id': 't-1',
  'paypal-transmission-sig': 'sig',
  'paypal-transmission-time': '2026-12-27T06:00:00Z',
};

/**
 * A fake PayPal (sandbox and live) keeping one order.
 *
 * @param verdict - What the verification call answers.
 * @returns Its fetch, requests and order.
 */
function createPayPalFake(verdict = 'SUCCESS') {
  const sandboxBasic = `Basic ${Buffer.from(`${CLIENT.clientId}:${CLIENT.clientSecret}`).toString('base64')}`;
  const order: Record<string, unknown> = {
    id: 'ORDER-1',
    status: 'PAYER_ACTION_REQUIRED',
    purchase_units: [
      {
        amount: { currency_code: 'USD', value: '20.00' },
        custom_id: [
          PAYMENT_REQUEST.metadata.storeId,
          PAYMENT_REQUEST.metadata.orderId,
          PAYMENT_REQUEST.metadata.paymentId,
        ].join(':'),
      },
    ],
    links: [{ rel: 'payer-action', href: 'https://www.sandbox.paypal.com/checkoutnow?token=1' }],
  };
  const capturedUnit = (status: string) => [
    {
      ...((order['purchase_units'] as object[])[0] ?? {}),
      payments: {
        captures: [{ id: 'CAP-1', status, amount: { currency_code: 'USD', value: '20.00' } }],
      },
    },
  ];
  let captureAnswer: 'ok' | 'declined' = 'ok';
  const fake = createProviderFake({
    [`POST /v1/oauth2/token`]: (request) =>
      request.headers.get('authorization') === sandboxBasic
        ? { status: 200, json: { access_token: 'A21-token', expires_in: 32_400 } }
        : { status: 401, json: { error: 'invalid_client' } },
    'POST /v2/checkout/orders': () => ({ status: 201, json: order }),
    'GET /v2/checkout/orders/:id': () => ({ status: 200, json: order }),
    'POST /v2/checkout/orders/:id/capture': () => {
      if (captureAnswer === 'declined') {
        return {
          status: 422,
          json: { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] },
        };
      }
      order['status'] = 'COMPLETED';
      order['purchase_units'] = capturedUnit('COMPLETED');
      return { status: 201, json: order };
    },
    'POST /v2/payments/captures/:id/refund': () => ({
      status: 201,
      json: { id: 'REF-1', status: 'PENDING', amount: { currency_code: 'USD', value: '5.00' } },
    }),
    'GET /v2/payments/refunds/:id': () => ({
      status: 200,
      json: { id: 'REF-1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '5.00' } },
    }),
    'POST /v1/notifications/webhooks': () => ({ status: 201, json: { id: 'WH-1' } }),
    'DELETE /v1/notifications/webhooks/:id': () => ({ status: 204 }),
    'POST /v1/notifications/verify-webhook-signature': () => ({
      status: 200,
      json: { verification_status: verdict },
    }),
  });
  // The sandbox client is refused on the live host.
  const routed: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.startsWith(LIVE_URL) && url.endsWith('/v1/oauth2/token')) {
      return Promise.resolve(new Response('{"error":"invalid_client"}', { status: 401 }));
    }
    return fake.fetch(input, init);
  };
  return {
    fetch: routed,
    requests: fake.requests,
    order,
    declineCaptures: () => {
      captureAnswer = 'declined';
    },
  };
}

/**
 * Builds the connector and its sandbox provider over a fake PayPal.
 *
 * @param verdict - What the verification call answers.
 * @returns The connector, provider and fake.
 */
function connectPayPal(verdict?: string) {
  const fake = createPayPalFake(verdict);
  const connector = createPayPalConnector({
    apiUrls: { live: LIVE_URL, test: TEST_URL },
    fetch: fake.fetch,
  });
  const provider = connector.createProvider({
    mode: 'test',
    credentials: CLIENT,
    webhook: { id: 'WH-1', secret: null },
    webhookUrl: 'https://api.zkzok.test/payments/v1/webhooks/paypal/s',
  });
  return { fake, connector, provider };
}

describe('connecting PayPal', () => {
  it('gets a token in the mode’s host, and names a client of the other mode', async () => {
    const { connector } = connectPayPal();
    expect(await connector.checkCredentials(CLIENT, 'test')).toBeNull();
    expect(await connector.checkCredentials(CLIENT, 'live')).toBe('modeMismatch');
    expect(await connector.checkCredentials({ clientId: 'x', clientSecret: 'y' }, 'test')).toBe(
      'invalid',
    );
  });

  it('creates the store’s webhook for the events it handles', async () => {
    const { connector, fake } = connectPayPal();
    const url = 'https://api.zkzok.test/payments/v1/webhooks/paypal/s';
    expect(await connector.registerWebhook(CLIENT, 'test', url)).toEqual({
      id: 'WH-1',
      secret: null,
    });
    const sent = JSON.parse(fake.requests.at(-1)?.body ?? '{}') as {
      url: string;
      event_types: { name: string }[];
    };
    expect(sent.url).toBe(url);
    expect(sent.event_types.map((event) => event.name)).toContain('CHECKOUT.ORDER.APPROVED');
    expect(fake.requests.at(-1)?.headers.get('authorization')).toBe('Bearer A21-token');
  });
});

describe('paying with PayPal', () => {
  it('creates an order in the currency’s decimals, keyed, and sends the shopper to PayPal', async () => {
    const { provider, fake } = connectPayPal();
    const started = await provider.createPayment({
      ...PAYMENT_REQUEST,
      amount: 2000,
      currency: 'USD',
    });
    expect(started.entry).toEqual({
      kind: 'redirect',
      url: 'https://www.sandbox.paypal.com/checkoutnow?token=1',
    });
    expect(started.payment).toMatchObject({
      id: 'ORDER-1',
      status: 'requiresPaymentMethod',
      amount: 2000,
      metadata: PAYMENT_REQUEST.metadata,
    });
    const sent = fake.requests.at(-1);
    expect(sent?.headers.get('paypal-request-id')).toBe('order:1');
    const body = JSON.parse(sent?.body ?? '{}') as {
      purchase_units: { amount: { value: string }; custom_id: string }[];
      payment_source: { paypal: { experience_context: { return_url: string } } };
    };
    expect(body.purchase_units[0]?.amount.value).toBe('20.00');
    expect(body.payment_source.paypal.experience_context.return_url).toBe(
      PAYMENT_REQUEST.returnUrl,
    );
  });

  it('waits for capture once approved, captures by key, and refunds the capture', async () => {
    const { provider, fake } = connectPayPal();
    fake.order['status'] = 'APPROVED';
    expect((await provider.retrievePayment('ORDER-1')).status).toBe('requiresCapture');
    expect(await provider.capturePayment('ORDER-1', 'capture:1')).toMatchObject({
      status: 'succeeded',
      amount: 2000,
      currency: 'USD',
    });
    expect(fake.requests.at(-1)?.headers.get('paypal-request-id')).toBe('capture:1');
    expect(await provider.refundPayment('ORDER-1', 500, 'refund:1')).toEqual({
      id: 'REF-1',
      status: 'pending',
      amount: 500,
    });
    const refund = fake.requests.at(-1);
    expect(refund?.path).toBe('/v2/payments/captures/CAP-1/refund');
    expect(JSON.parse(refund?.body ?? '{}')).toMatchObject({
      amount: { currency_code: 'USD', value: '5.00' },
      custom_id: 'ORDER-1',
    });
    expect((await provider.retrieveRefund('REF-1')).status).toBe('succeeded');
  });

  it('records a declined capture as a failed card', async () => {
    const { provider, fake } = connectPayPal();
    fake.order['status'] = 'APPROVED';
    fake.declineCaptures();
    expect(await provider.capturePayment('ORDER-1', 'capture:1')).toMatchObject({
      status: 'failed',
      failureCode: 'instrument_declined',
    });
  });
});

describe('PayPal’s webhooks', () => {
  const approved = JSON.stringify({
    id: 'WH-EVT-1',
    event_type: 'CHECKOUT.ORDER.APPROVED',
    resource: { id: 'ORDER-1' },
  });

  it('holds only when PayPal verifies it, with every signature header', async () => {
    const { provider, fake } = connectPayPal();
    expect(await provider.verifyWebhook(new Headers(SIGNATURE_HEADERS), approved)).toMatchObject({
      eventId: 'WH-EVT-1',
      paymentRef: 'ORDER-1',
      refundRef: null,
    });
    const check = JSON.parse(fake.requests.at(-1)?.body ?? '{}') as Record<string, unknown>;
    expect(check).toMatchObject({ webhook_id: 'WH-1', transmission_id: 't-1' });
    const missing = new Headers(SIGNATURE_HEADERS);
    missing.delete('paypal-transmission-sig');
    expect(await provider.verifyWebhook(missing, approved)).toBeNull();
    const refused = connectPayPal('FAILURE');
    expect(
      await refused.provider.verifyWebhook(new Headers(SIGNATURE_HEADERS), approved),
    ).toBeNull();
  });

  it('names the order of a capture and of a refund', async () => {
    const { provider } = connectPayPal();
    const capture = JSON.stringify({
      id: 'WH-EVT-2',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: { id: 'CAP-1', supplementary_data: { related_ids: { order_id: 'ORDER-1' } } },
    });
    const refund = JSON.stringify({
      id: 'WH-EVT-3',
      event_type: 'PAYMENT.CAPTURE.REFUNDED',
      resource: { id: 'REF-1', custom_id: 'ORDER-1' },
    });
    expect(await provider.verifyWebhook(new Headers(SIGNATURE_HEADERS), capture)).toMatchObject({
      paymentRef: 'ORDER-1',
      refundRef: null,
    });
    expect(await provider.verifyWebhook(new Headers(SIGNATURE_HEADERS), refund)).toMatchObject({
      paymentRef: 'ORDER-1',
      refundRef: 'REF-1',
    });
  });
});
