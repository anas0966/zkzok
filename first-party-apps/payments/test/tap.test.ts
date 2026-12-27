// The Tap app against a fake Tap (P5-06): keys checked by prefix and by Tap, a charge on Tap's
// page with the store's address for its notices, the charge's states, refunds, and a notice
// that is never believed: it is read back from Tap with the store's key.
import { describe, expect, it } from 'vitest';
import { createTapConnector } from '../src/tap.ts';
import { PAYMENT_REQUEST, createProviderFake, type FakeRequest } from './provider-fake.ts';

const SECRET = 'sk_test_FAKEtapSecretKey000001';
const PUBLISHABLE = 'pk_test_FAKEtapPublicKey000001';
const WEBHOOK_URL = 'https://api.zkzok.test/payments/v1/webhooks/tap/s';

/**
 * A fake Tap keeping one charge and one refund.
 *
 * @returns Its fetch, requests and charge.
 */
function createTapFake() {
  const charge: Record<string, unknown> = {
    id: 'chg_TS02A5720231433Qs1w0809820',
    status: 'INITIATED',
    amount: 52,
    currency: 'JOD',
    metadata: PAYMENT_REQUEST.metadata,
    transaction: { url: 'https://checkout.tap.company/?mode=page&token=1' },
  };
  const authorized = (request: FakeRequest) =>
    request.headers.get('authorization') === `Bearer ${SECRET}`;
  const fake = createProviderFake({
    'POST /v2/charges': () => ({ status: 200, json: charge }),
    'GET /v2/charges/:id': (request, params) => {
      if (!authorized(request)) return { status: 401, json: { errors: [{ code: '2107' }] } };
      return params['id'] === charge['id']
        ? { status: 200, json: charge }
        : { status: 404, json: { errors: [{ code: '1140' }] } };
    },
    'POST /v2/refunds': () => ({
      status: 200,
      json: { id: 're_TS0001', status: 'PENDING', amount: 10.5, currency: 'JOD' },
    }),
    'GET /v2/refunds/:id': () => ({
      status: 200,
      json: {
        id: 're_TS0001',
        status: 'REFUNDED',
        amount: 10.5,
        currency: 'JOD',
        charge_id: charge['id'],
      },
    }),
  });
  return { ...fake, charge };
}

/**
 * Builds the connector and its provider over a fake Tap.
 *
 * @returns The connector, provider and fake.
 */
function connectTap() {
  const fake = createTapFake();
  const connector = createTapConnector({ apiUrl: 'https://tap.test', fetch: fake.fetch });
  const provider = connector.createProvider({
    mode: 'test',
    credentials: { publishableKey: PUBLISHABLE, secretKey: SECRET },
    webhook: { id: null, secret: null },
    webhookUrl: WEBHOOK_URL,
  });
  return { fake, connector, provider };
}

describe('connecting Tap', () => {
  it('checks the keys’ mode by prefix and the secret with Tap; nothing to register', async () => {
    const { connector } = connectTap();
    const check = (secretKey: string, mode: 'test' | 'live') =>
      connector.checkCredentials({ publishableKey: PUBLISHABLE, secretKey }, mode);
    expect(await check(SECRET, 'test')).toBeNull();
    expect(await check(SECRET, 'live')).toBe('modeMismatch');
    expect(await check('sk_test_FAKEWrongKeyButWellFormed1', 'test')).toBe('invalid');
    expect(await check('not-a-key', 'test')).toBe('invalid');
    expect(await connector.registerWebhook({}, 'test', WEBHOOK_URL)).toEqual({
      id: null,
      secret: null,
    });
  });
});

describe('paying with Tap', () => {
  it('creates a charge in major units on Tap’s page, with the store’s address and the shopper', async () => {
    const { provider, fake } = connectTap();
    const started = await provider.createPayment({
      ...PAYMENT_REQUEST,
      amount: 52_000,
      currency: 'JOD',
    });
    expect(started.entry).toEqual({
      kind: 'redirect',
      url: 'https://checkout.tap.company/?mode=page&token=1',
    });
    expect(started.payment).toMatchObject({ status: 'requiresPaymentMethod', amount: 52_000 });
    expect(JSON.parse(fake.requests.at(-1)?.body ?? '{}')).toMatchObject({
      amount: 52,
      currency: 'JOD',
      source: { id: 'src_all' },
      post: { url: WEBHOOK_URL },
      redirect: { url: PAYMENT_REQUEST.returnUrl },
      reference: { transaction: PAYMENT_REQUEST.metadata.paymentId },
      customer: {
        first_name: 'Rania',
        email: 'rania@example.test',
        phone: { country_code: '962', number: '791234567' },
      },
    });
  });

  it('maps the charge’s states and refunds it', async () => {
    const { provider, fake } = connectTap();
    const ref = String(fake.charge['id']);
    fake.charge['status'] = 'CAPTURED';
    expect((await provider.retrievePayment(ref)).status).toBe('succeeded');
    fake.charge['status'] = 'DECLINED';
    fake.charge['response'] = { code: '051' };
    expect(await provider.retrievePayment(ref)).toMatchObject({
      status: 'failed',
      failureCode: '051',
    });
    fake.charge['status'] = 'ABANDONED';
    expect((await provider.retrievePayment(ref)).status).toBe('canceled');
    expect(await provider.refundPayment(ref, 10_500, 'refund:1')).toEqual({
      id: 're_TS0001',
      status: 'pending',
      amount: 10_500,
    });
    expect(JSON.parse(fake.requests.at(-1)?.body ?? '{}')).toMatchObject({
      charge_id: ref,
      amount: 10.5,
      post: { url: WEBHOOK_URL },
    });
    expect((await provider.retrieveRefund('re_TS0001')).status).toBe('succeeded');
  });
});

describe('Tap’s notices', () => {
  it('reads the charge from Tap: its state there, not the notice’s, makes the event', async () => {
    const { provider, fake } = connectTap();
    const ref = String(fake.charge['id']);
    fake.charge['status'] = 'INITIATED';
    // The notice claims a capture; Tap says otherwise.
    const notice = JSON.stringify({ id: ref, status: 'CAPTURED' });
    expect(await provider.verifyWebhook(new Headers(), notice)).toMatchObject({
      eventId: `${ref}:INITIATED`,
      paymentRef: ref,
    });
    // A charge Tap does not know for this key, or a body that names none.
    expect(
      await provider.verifyWebhook(new Headers(), JSON.stringify({ id: 'chg_unknown01' })),
    ).toBeNull();
    expect(await provider.verifyWebhook(new Headers(), '{"id":"../x"}')).toBeNull();
    expect(await provider.verifyWebhook(new Headers(), 'not json')).toBeNull();
  });

  it('reads a refund’s notice back too, naming its charge', async () => {
    const { provider, fake } = connectTap();
    expect(
      await provider.verifyWebhook(new Headers(), JSON.stringify({ id: 're_TS0001' })),
    ).toMatchObject({
      eventId: 're_TS0001:REFUNDED',
      paymentRef: fake.charge['id'],
      refundRef: 're_TS0001',
    });
  });
});
