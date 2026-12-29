// Stripe as the billing gateway (docs/tasks/P5-12-billing.md, part 1b), against a fake Stripe:
// a card saved through a `setup` Checkout and read back for its account only; a charge made
// while the owner is away, with the attempt's key; a bank refusal and a confirmation the bank
// asks for; a failure that must be tried again; and the webhook, read back from Stripe.
import { signWebhookBody } from '@zkzok/app-sdk/payments';
import { describe, expect, it } from 'vitest';
import { ProviderRequestError } from '../src/http.ts';
import { createStripeBillingGateway } from '../src/stripe-billing.ts';
import { createProviderFake, type FakeAnswer } from './provider-fake.ts';

const SECRET = 'sk_test_FAKE51billingKEY';
const ENDPOINT_SECRET = 'whsec_billing_secret';
const ACCOUNT = '01a2c1bd-0000-7000-8000-000000000001';
const CARD = { brand: 'visa', last4: '4242', exp_month: 4, exp_year: 2030 };

/**
 * Builds the gateway over a fake Stripe whose charge answers as given.
 *
 * @param charge - What creating the PaymentIntent answers.
 * @param intent - What reading a PaymentIntent answers.
 * @returns The gateway and the fake's requests.
 */
function createGateway(
  charge: FakeAnswer = { status: 200, json: { id: 'pi_1', status: 'succeeded' } },
  intent: FakeAnswer = { status: 200, json: { id: 'pi_1', status: 'succeeded' } },
) {
  let token = '';
  const fake = createProviderFake({
    'POST /v1/customers': () => ({ status: 200, json: { id: 'cus_A1' } }),
    'GET /v1/customers/:id': (_request, { id }) => ({
      status: 200,
      json: { id, metadata: { accountId: id === 'cus_A1' ? ACCOUNT : 'someone-else' } },
    }),
    'POST /v1/checkout/sessions': (request) => {
      token = new URLSearchParams(request.body).get('client_reference_id') ?? '';
      return { status: 200, json: { id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' } };
    },
    'GET /v1/checkout/sessions': () => ({
      status: 200,
      json: {
        // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's answers.
        data: [
          { client_reference_id: 'other', customer: 'cus_A1', setup_intent: null },
          {
            client_reference_id: token,
            customer: 'cus_A1',
            setup_intent: { status: 'succeeded', payment_method: { id: 'pm_1', card: CARD } },
          },
        ],
      },
    }),
    'POST /v1/payment_intents': () => charge,
    'GET /v1/payment_intents/:id': () => intent,
  });
  const gateway = createStripeBillingGateway({
    secretKey: SECRET,
    webhookSecret: ENDPOINT_SECRET,
    apiUrl: 'https://stripe.test',
    fetch: fake.fetch,
  });
  return { gateway, requests: fake.requests };
}

const CHARGE = {
  customerRef: 'cus_A1',
  methodRef: 'pm_1',
  amountCents: 7900,
  currency: 'USD',
  idempotencyKey: 'invoice:abc:1',
  description: 'INV-2027-001',
};

describe('saving a card', () => {
  it('opens a setup Checkout for a new customer and reads the card back for its account', async () => {
    const { gateway, requests } = createGateway();
    const setup = await gateway.startCardSetup({
      accountId: ACCOUNT,
      email: 'owner@shop.test',
      name: 'Rania',
      customerRef: null,
      returnUrl: 'https://admin.zkzok.test/s/1/settings/billing',
    });
    expect(setup.url).toBe('https://checkout.stripe.test/cs_1');
    const created = requests.find((request) => request.path === '/v1/customers');
    expect(new URLSearchParams(created?.body).get('metadata[accountId]')).toBe(ACCOUNT);
    expect(created?.headers.get('idempotency-key')).toMatch(/^customer:/u);
    const session = new URLSearchParams(
      requests.find((request) => request.path === '/v1/checkout/sessions')?.body,
    );
    expect(Object.fromEntries(session)).toMatchObject({
      mode: 'setup',
      currency: 'usd',
      customer: 'cus_A1',
    });
    expect(session.get('success_url')).toBe(
      `https://admin.zkzok.test/s/1/settings/billing?setup=${encodeURIComponent(setup.setupRef)}`,
    );
    expect(
      requests.every((request) => request.headers.get('authorization') === `Bearer ${SECRET}`),
    ).toBe(true);

    expect(await gateway.readCardSetup(setup.setupRef, ACCOUNT)).toEqual({
      customerRef: 'cus_A1',
      methodRef: 'pm_1',
      brand: 'visa',
      last4: '4242',
      expMonth: 4,
      expYear: 2030,
    });
    // Another account, a forged customer or token, and a malformed reference read nothing.
    expect(await gateway.readCardSetup(setup.setupRef, 'another-account')).toBeNull();
    expect(
      await gateway.readCardSetup(`cus_B2.${setup.setupRef.split('.')[1] ?? ''}`, ACCOUNT),
    ).toBeNull();
    expect(await gateway.readCardSetup(`cus_A1.${'0'.repeat(32)}`, ACCOUNT)).toBeNull();
    expect(await gateway.readCardSetup('not-a-ref', ACCOUNT)).toBeNull();
  });

  it('reuses a known customer', async () => {
    const { gateway, requests } = createGateway();
    await gateway.startCardSetup({
      accountId: ACCOUNT,
      email: 'owner@shop.test',
      name: 'Rania',
      customerRef: 'cus_A1',
      returnUrl: 'https://admin.zkzok.test/back',
    });
    expect(requests.map((request) => request.path)).toEqual(['/v1/checkout/sessions']);
  });
});

describe('charging a card', () => {
  it('charges off session with the attempt’s key', async () => {
    const { gateway, requests } = createGateway();
    expect(await gateway.chargeCard(CHARGE)).toEqual({
      status: 'succeeded',
      ref: 'pi_1',
      declineCode: null,
      actionUrl: null,
    });
    const [request] = requests;
    expect(request?.headers.get('idempotency-key')).toBe('invoice:abc:1');
    expect(Object.fromEntries(new URLSearchParams(request?.body))).toMatchObject({
      amount: '7900',
      currency: 'usd',
      customer: 'cus_A1',
      payment_method: 'pm_1',
      off_session: 'true',
      confirm: 'true',
    });
  });

  it('reads a refusal, a confirmation the bank asks for, and a payment still processing', async () => {
    const declined = createGateway({
      status: 402,
      json: {
        error: {
          type: 'card_error',
          code: 'card_declined',
          decline_code: 'insufficient_funds',
          payment_intent: { id: 'pi_2', status: 'requires_payment_method' },
        },
      },
    });
    expect(await declined.gateway.chargeCard(CHARGE)).toEqual({
      status: 'failed',
      ref: 'pi_2',
      declineCode: 'insufficient_funds',
      actionUrl: null,
    });
    const authenticate = createGateway({
      status: 402,
      json: { error: { type: 'card_error', code: 'authentication_required' } },
    });
    expect(await authenticate.gateway.chargeCard(CHARGE)).toEqual({
      status: 'requiresAction',
      ref: 'key:invoice:abc:1',
      declineCode: null,
      actionUrl: null,
    });
    const redirect = createGateway({
      status: 200,
      json: {
        id: 'pi_3',
        status: 'requires_action',
        next_action: { redirect_to_url: { url: 'https://bank.test/3ds' } },
      },
    });
    expect(await redirect.gateway.chargeCard(CHARGE)).toMatchObject({
      status: 'requiresAction',
      actionUrl: 'https://bank.test/3ds',
    });
    const processing = createGateway({ status: 200, json: { id: 'pi_4', status: 'processing' } });
    expect(await processing.gateway.chargeCard(CHARGE)).toMatchObject({ status: 'requiresAction' });
  });

  it('throws when Stripe fails or cannot be reached, so the attempt is tried again', async () => {
    const down = createGateway({ status: 500, json: { error: { type: 'api_error' } } });
    await expect(down.gateway.chargeCard(CHARGE)).rejects.toBeInstanceOf(ProviderRequestError);
    const unreachable = createGateway(null);
    await expect(unreachable.gateway.chargeCard(CHARGE)).rejects.toMatchObject({ status: 0 });
  });
});

describe('the billing webhook', () => {
  const event = JSON.stringify({
    id: 'evt_1',
    type: 'payment_intent.succeeded',
    // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's answers.
    data: { object: { id: 'pi_9', object: 'payment_intent', status: 'succeeded' } },
  });

  it('reads the payment back from Stripe once the signature holds', async () => {
    const { gateway, requests } = createGateway(undefined, {
      status: 200,
      json: { id: 'pi_9', status: 'payment_failed_but_body_said_succeeded' },
    });
    const headers = new Headers({
      'stripe-signature': signWebhookBody(ENDPOINT_SECRET, event, new Date()),
    });
    expect(await gateway.readWebhookCharge(headers, event)).toEqual({
      ref: 'pi_9',
      charge: { status: 'failed', ref: 'pi_9', declineCode: 'card_declined', actionUrl: null },
    });
    expect(requests.map((request) => request.path)).toEqual(['/v1/payment_intents/pi_9']);
  });

  it('ignores a forged signature, another event, and a gateway without its secret', async () => {
    const { gateway, requests } = createGateway();
    const forged = new Headers({
      'stripe-signature': signWebhookBody('whsec_other', event, new Date()),
    });
    expect(await gateway.readWebhookCharge(forged, event)).toBeNull();
    const other = JSON.stringify({
      id: 'evt_2',
      type: 'customer.created',
      // eslint-disable-next-line id-denylist -- `data` is the field's name in Stripe's answers.
      data: { object: { id: 'cus_1', object: 'customer' } },
    });
    const signed = new Headers({
      'stripe-signature': signWebhookBody(ENDPOINT_SECRET, other, new Date()),
    });
    expect(await gateway.readWebhookCharge(signed, other)).toBeNull();
    const unsigned = createStripeBillingGateway({
      secretKey: SECRET,
      webhookSecret: null,
      apiUrl: 'https://stripe.test',
    });
    expect(await unsigned.readWebhookCharge(signed, event)).toBeNull();
    expect(requests).toEqual([]);
  });
});
