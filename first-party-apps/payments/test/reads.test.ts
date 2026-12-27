// The payouts page's reads against fake providers (P5-07): Stripe's balance, payouts and
// disputes in the contract's states and minor units with their dashboard links; PayPal's
// disputes; the dispute events that alert the store; Tap offering only its dashboard.
import { signWebhookBody } from '@zkzok/app-sdk/payments';
import { describe, expect, it } from 'vitest';
import { createPayPalConnector } from '../src/paypal.ts';
import { createStripeConnector } from '../src/stripe.ts';
import { createTapConnector } from '../src/tap.ts';
import { createProviderFake } from './provider-fake.ts';

const CONNECTION = {
  mode: 'test' as const,
  credentials: {
    publishableKey: 'pk_test_FAKEreadsKey000001',
    secretKey: 'sk_test_FAKEreadsKey000001',
    clientId: 'client',
    clientSecret: 'secret',
  },
  webhook: { id: 'WH-1', secret: 'whsec_reads' },
  webhookUrl: 'https://api.zkzok.test/payments/v1/webhooks/x/s',
};

const STRIPE = createProviderFake({
  'GET /v1/balance': () => ({
    status: 200,
    json: {
      available: [{ amount: 321_040, currency: 'usd' }],
      pending: [{ amount: 52_000, currency: 'jod' }],
    },
  }),
  'GET /v1/payouts': () => ({
    status: 200,
    json: {
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
      data: [
        {
          id: 'po_1',
          amount: 214_000,
          currency: 'usd',
          status: 'in_transit',
          arrival_date: 1_796_428_800,
          destination: { bank_name: 'Arab Bank', last4: '4410' },
        },
        {
          id: 'po_2',
          amount: 172_200,
          currency: 'usd',
          status: 'failed',
          arrival_date: 1_796_083_200,
          failure_code: 'account_closed',
          destination: 'ba_1',
        },
      ],
    },
  }),
  'GET /v1/disputes': () => ({
    status: 200,
    json: {
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's lists.
      data: [
        {
          id: 'dp_1',
          amount: 8900,
          currency: 'usd',
          reason: 'product_not_received',
          status: 'needs_response',
          created: 1_796_000_000,
          evidence_details: { due_by: 1_796_600_000 },
          payment_intent: { metadata: { orderId: 'order-1' } },
        },
        {
          id: 'dp_2',
          amount: 1000,
          currency: 'usd',
          reason: 'fraudulent',
          status: 'won',
          created: 1_795_000_000,
          evidence_details: { due_by: 1_795_600_000 },
          payment_intent: 'pi_2',
        },
      ],
    },
  }),
});

describe('Stripe’s reads', () => {
  const stripe = createStripeConnector({
    apiUrl: 'https://stripe.test',
    fetch: STRIPE.fetch,
  }).createProvider(CONNECTION);

  it('reads the balance per currency and the payouts with their bank', async () => {
    expect(await stripe.retrieveBalance?.()).toEqual({
      available: [{ amount: 321_040, currency: 'USD' }],
      pending: [{ amount: 52_000, currency: 'JOD' }],
    });
    expect(await stripe.listPayouts?.()).toEqual([
      expect.objectContaining({
        id: 'po_1',
        status: 'inTransit',
        destination: 'Arab Bank •••• 4410',
        arrivalDate: new Date(1_796_428_800_000),
      }),
      expect.objectContaining({
        status: 'failed',
        failureCode: 'account_closed',
        destination: null,
      }),
    ]);
    expect(STRIPE.requests.at(-1)?.query.get('expand[]')).toBe('data.destination');
  });

  it('reads the disputes, with a deadline only while a response is due, and their order', async () => {
    const [due, won] = (await stripe.listDisputes?.()) ?? [];
    expect(due).toMatchObject({
      status: 'needsResponse',
      respondBy: new Date(1_796_600_000_000),
      orderId: 'order-1',
      dashboardUrl: 'https://dashboard.stripe.com/test/disputes/dp_1',
    });
    expect(won).toMatchObject({ status: 'won', respondBy: null, orderId: null });
  });

  it('turns a dispute event into the store’s alert', async () => {
    const body = JSON.stringify({
      id: 'evt_d1',
      type: 'charge.dispute.created',
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's events.
      data: { object: { id: 'dp_1', amount: 8900, currency: 'usd', reason: 'fraudulent' } },
    });
    const headers = new Headers({ 'stripe-signature': signWebhookBody('whsec_reads', body) });
    expect(await stripe.verifyWebhook(headers, body)).toMatchObject({
      paymentRef: '',
      dispute: { id: 'dp_1', amount: 8900, currency: 'USD', reason: 'fraudulent' },
    });
  });

  it('links the live dashboard for live keys', () => {
    expect(createStripeConnector().readDashboardUrl('live')).toBe('https://dashboard.stripe.com');
  });
});

describe('PayPal’s and Tap’s reads', () => {
  const PAYPAL = createProviderFake({
    'POST /v1/oauth2/token': () => ({ status: 200, json: { access_token: 't', expires_in: 3600 } }),
    'GET /v1/customer/disputes': () => ({
      status: 200,
      json: {
        items: [
          {
            dispute_id: 'PP-D-1',
            reason: 'MERCHANDISE_OR_SERVICE_NOT_RECEIVED',
            status: 'WAITING_FOR_SELLER_RESPONSE',
            dispute_amount: { currency_code: 'USD', value: '89.00' },
            seller_response_due_date: '2026-12-09T00:00:00Z',
            create_time: '2026-11-29T10:00:00Z',
          },
          { dispute_id: 'PP-D-2', status: 'RESOLVED' },
        ],
      },
    }),
    'POST /v1/notifications/verify-webhook-signature': () => ({
      status: 200,
      json: { verification_status: 'SUCCESS' },
    }),
  });
  const connector = createPayPalConnector({
    apiUrls: { test: 'https://paypal.test', live: 'https://paypal.test' },
    fetch: PAYPAL.fetch,
  });
  const paypal = connector.createProvider(CONNECTION);

  it('reads PayPal’s disputes, with no balance or payout read', async () => {
    expect(await paypal.listDisputes?.()).toEqual([
      expect.objectContaining({
        id: 'PP-D-1',
        amount: 8900,
        status: 'needsResponse',
        respondBy: new Date('2026-12-09T00:00:00Z'),
        dashboardUrl: 'https://www.sandbox.paypal.com/resolutioncenter',
      }),
      expect.objectContaining({ id: 'PP-D-2', status: 'closed', amount: 0, respondBy: null }),
    ]);
    expect('retrieveBalance' in paypal).toBe(false);
    expect('listPayouts' in paypal).toBe(false);
    expect(connector.readDashboardUrl('live')).toBe('https://www.paypal.com/resolutioncenter');
  });

  it('turns PayPal’s dispute event into the store’s alert', async () => {
    const headers = new Headers({
      'paypal-auth-algo': 'a',
      'paypal-cert-url': 'b',
      'paypal-transmission-id': 'c',
      'paypal-transmission-sig': 'd',
      'paypal-transmission-time': 'e',
    });
    const body = JSON.stringify({
      id: 'WH-D-1',
      event_type: 'CUSTOMER.DISPUTE.CREATED',
      resource: {
        dispute_id: 'PP-D-1',
        reason: 'UNAUTHORISED',
        dispute_amount: { currency_code: 'USD', value: '12.50' },
      },
    });
    expect(await paypal.verifyWebhook(headers, body)).toMatchObject({
      dispute: { id: 'PP-D-1', amount: 1250, currency: 'USD', reason: 'UNAUTHORISED' },
    });
    // An event that names nothing is not ours.
    const empty = JSON.stringify({
      id: 'WH-2',
      event_type: 'PAYMENT.CAPTURE.COMPLETED',
      resource: {},
    });
    expect(await paypal.verifyWebhook(headers, empty)).toBeNull();
  });

  it('offers Tap’s dashboard and no reads', () => {
    const tap = createTapConnector();
    expect(tap.readDashboardUrl('test')).toBe('https://businesses.tap.company');
    const provider = tap.createProvider(CONNECTION);
    expect(
      ['retrieveBalance', 'listPayouts', 'listDisputes'].filter((read) => read in provider),
    ).toEqual([]);
  });
});
