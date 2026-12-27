// Stores' connections to payment apps (P5-06, ADR-0031): keys checked with the provider before
// anything is saved, kept sealed and never read back, the webhook registered for the store,
// connected again with the saved secret, checked, disconnected; and the shopper's return
// reading the payment (PayPal's approved payment is taken).
import { runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import { addStoreApp } from '../src/modules/apps/index.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import {
  PaymentError,
  checkPaymentAppConnection,
  connectPaymentApp,
  disconnectPaymentApp,
  isStoreTakingCards,
  listPaymentAppConnections,
  paymentAppConnections,
  readPaymentAppConnection,
  startOrderPayment,
  syncOrderPayment,
} from '../src/modules/payments/index.ts';
import { TEST_PAYMENT_KEYS, markTestStoreVerified } from '../src/testing/verification.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  type OrderShop,
} from './order-harness.ts';
import {
  createCardShop,
  createFakePaymentProvider,
  createPaymentDeps,
  type FakeConnectorCalls,
} from './payment-harness.ts';
import { readData, runAs } from './graphql-harness.ts';
import { client } from './store-harness.ts';

/**
 * A verified shop with Stripe installed, not yet connected.
 *
 * @returns The shop.
 */
async function createInstalledShop(): Promise<OrderShop> {
  const shop = await createOrderShop();
  await markTestStoreVerified(client, shop.storeId);
  await addStoreApp(client, shop.owner, shop.storeId, 'stripe', 'free');
  return shop;
}

/**
 * Reads the code a connection call was refused with.
 *
 * @param work - The call.
 * @returns Its code and field.
 */
async function catchPaymentError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof PaymentError) return [error.code, error.field];
    throw error;
  }
  throw new Error('Expected a PaymentError.');
}

describe('connecting a payment app', () => {
  it('checks the keys, registers the store’s webhook and never reads the secret back', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    expect(await readPaymentAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    const connected = await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(connected).toMatchObject({
      appId: 'stripe',
      mode: 'test',
      status: 'connected',
      secretHint: TEST_PAYMENT_KEYS.secretKey.slice(-4),
      publicKey: TEST_PAYMENT_KEYS.publishableKey,
      webhookUrl: `https://api.zkzok.test/payments/v1/webhooks/stripe/${shop.storeId}`,
      lastEvent: null,
    });
    expect(calls.registered).toEqual([connected.webhookUrl]);
    // Neither the answer nor the row holds the secret key or the webhook's secret in clear.
    expect(JSON.stringify(connected)).not.toContain(TEST_PAYMENT_KEYS.secretKey);
    const [row] = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.select().from(paymentAppConnections),
    );
    expect(JSON.stringify(row)).not.toContain(TEST_PAYMENT_KEYS.secretKey);
    expect(JSON.stringify(row)).not.toContain('whsec_store');
    expect(await listPaymentAppConnections(deps, shop.owner, shop.storeId)).toHaveLength(1);
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(true);
  });

  it('saves nothing when the provider refuses the keys, their mode, or cannot be reached', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    const connect = (mode: 'test' | 'live', secretKey: string, publishableKey = 'pk_test_sim_1') =>
      catchPaymentError(
        connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
          mode,
          credentials: { publishableKey, secretKey },
        }),
      );
    expect(await connect('test', 'sk_test_reject_1')).toEqual(['CREDENTIALS_INVALID', undefined]);
    expect(await connect('live', 'sk_test_sim_1')).toEqual(['MODE_MISMATCH', undefined]);
    expect(await connect('test', 'sk_test_down_1')).toEqual(['PROVIDER_UNREACHABLE', undefined]);
    expect(await connect('test', '')).toEqual(['VALIDATION', 'secretKey']);
    expect(await connect('test', 'sk test with spaces')).toEqual(['VALIDATION', 'secretKey']);
    expect(await readPaymentAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
  });

  it('refuses an app that is not installed, or a member of another store', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    const other = await createOrderShop();
    const input = { mode: 'test' as const, credentials: TEST_PAYMENT_KEYS };
    expect(
      await catchPaymentError(connectPaymentApp(deps, other.owner, other.storeId, 'stripe', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(
      await catchPaymentError(connectPaymentApp(deps, shop.owner, shop.storeId, 'reviews', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(
      await catchPaymentError(connectPaymentApp(deps, other.owner, shop.storeId, 'stripe', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', input);
    expect(
      await catchPaymentError(readPaymentAppConnection(deps, other.owner, shop.storeId, 'stripe')),
    ).toEqual(['NOT_FOUND', undefined]);
  });

  it('connects again with the saved secret, replacing the webhook; a new mode needs a new secret', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    const again = await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: { publishableKey: 'pk_test_sim_rotated', secretKey: '' },
    });
    expect(again).toMatchObject({
      publicKey: 'pk_test_sim_rotated',
      secretHint: TEST_PAYMENT_KEYS.secretKey.slice(-4),
    });
    expect(calls.removed).toEqual(['we_1']);
    expect(calls.registered).toHaveLength(2);
    expect(
      await catchPaymentError(
        connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
          mode: 'live',
          credentials: { publishableKey: 'pk_live_sim_1', secretKey: '' },
        }),
      ),
    ).toEqual(['VALIDATION', 'secretKey']);
  });

  it('marks the connection as an error when its keys stop working, and the card option goes', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(await checkPaymentAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toMatchObject(
      { status: 'connected', problem: null },
    );
    const connector = deps.apps('stripe');
    if (!connector) throw new Error('no connector');
    const revoked = {
      ...deps,
      apps: () => ({ ...connector, checkCredentials: () => Promise.resolve('invalid' as const) }),
    };
    expect(
      await checkPaymentAppConnection(revoked, shop.owner, shop.storeId, 'stripe'),
    ).toMatchObject({ status: 'error', problem: 'invalid' });
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    const down = {
      ...deps,
      apps: () => ({
        ...connector,
        checkCredentials: () => Promise.resolve('unreachable' as const),
      }),
    };
    expect(
      await catchPaymentError(checkPaymentAppConnection(down, shop.owner, shop.storeId, 'stripe')),
    ).toEqual(['PROVIDER_UNREACHABLE', undefined]);
  });

  it('disconnects: the webhook goes at the provider and the keys here', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    await connectPaymentApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(await disconnectPaymentApp(deps, shop.owner, shop.storeId, 'stripe')).toBe('stripe');
    expect(calls.removed).toEqual(['we_1']);
    expect(await readPaymentAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    expect(
      await catchPaymentError(disconnectPaymentApp(deps, shop.owner, shop.storeId, 'stripe')),
    ).toEqual(['NOT_FOUND', undefined]);
  });
});

describe('the shopper’s return', () => {
  it('reads the payment from the provider and takes an approved one once', async () => {
    const provider = createFakePaymentProvider();
    const deps = createPaymentDeps(provider);
    const shop = await createCardShop(deps);
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const placed = await createOrder(
      { ...ORDER_DEPS, isCardPaymentReady: (storeId) => isStoreTakingCards(deps, storeId) },
      shop.storeId,
      token,
      buildShopOrderInput(shop, { paymentMethod: 'card' }),
    );
    await startOrderPayment(deps, shop.storeId, placed.orderId, 'https://shop.test/back', false);
    expect(await syncOrderPayment(deps, shop.storeId, placed.orderId)).toMatchObject({
      paid: false,
      status: 'pending',
    });
    provider.settle(provider.lastPaymentRef(), { status: 'requiresCapture' });
    expect(await syncOrderPayment(deps, shop.storeId, placed.orderId)).toMatchObject({
      paid: true,
      status: 'succeeded',
    });
    expect(provider.captureKeys).toHaveLength(1);
    // Paid: nothing more is asked of the provider.
    await syncOrderPayment(deps, shop.storeId, placed.orderId);
    expect(provider.captureKeys).toHaveLength(1);
  });
});

describe('payment apps in GraphQL', () => {
  const CONNECT = `mutation ($storeId: ID!, $appId: ID!, $mode: PaymentAppMode!, $credentials: [PaymentCredentialInput!]!) {
    connectPaymentApp(storeId: $storeId, appId: $appId, mode: $mode, credentials: $credentials) {
      appId mode status secretHint publicKey
    }
  }`;

  it('connects with the simulator’s keys, reads, checks and disconnects, never answering a secret', async () => {
    const shop = await createInstalledShop();
    const { storeId, owner } = shop;
    expect(
      readData<{ paymentAppSetup: unknown }>(
        await runAs(
          owner,
          `query ($storeId: ID!) { paymentAppSetup(storeId: $storeId, appId: "paypal") { fields { name secret } currencies } }`,
          { storeId },
        ),
      ).paymentAppSetup,
    ).toMatchObject({
      fields: [
        { name: 'clientId', secret: false },
        { name: 'clientSecret', secret: true },
      ],
    });
    const refused = await runAs(owner, CONNECT, {
      storeId,
      appId: 'stripe',
      mode: 'live',
      credentials: [
        { name: 'publishableKey', value: TEST_PAYMENT_KEYS.publishableKey },
        { name: 'secretKey', value: TEST_PAYMENT_KEYS.secretKey },
      ],
    });
    expect(refused.errors?.[0]?.extensions['code']).toBe('MODE_MISMATCH');
    const connected = await runAs(owner, CONNECT, {
      storeId,
      appId: 'stripe',
      mode: 'test',
      credentials: [
        { name: 'publishableKey', value: TEST_PAYMENT_KEYS.publishableKey },
        { name: 'secretKey', value: TEST_PAYMENT_KEYS.secretKey },
      ],
    });
    expect(readData<{ connectPaymentApp: unknown }>(connected).connectPaymentApp).toEqual({
      appId: 'stripe',
      mode: 'test',
      status: 'connected',
      secretHint: TEST_PAYMENT_KEYS.secretKey.slice(-4),
      publicKey: TEST_PAYMENT_KEYS.publishableKey,
    });
    expect(JSON.stringify(connected)).not.toContain(TEST_PAYMENT_KEYS.secretKey);
    const read = readData<{ paymentAppConnections: { appId: string; lastEvent: unknown }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) {
          paymentAppConnections(storeId: $storeId) { appId webhookUrl lastEvent { type } }
          paymentAppConnection(storeId: $storeId, appId: "stripe") { appId currencies }
        }`,
        { storeId },
      ),
    );
    expect(read.paymentAppConnections).toEqual([
      expect.objectContaining({ appId: 'stripe', lastEvent: null }),
    ]);
    expect(
      readData<{ checkPaymentAppConnection: { status: string } }>(
        await runAs(
          owner,
          `mutation ($storeId: ID!) { checkPaymentAppConnection(storeId: $storeId, appId: "stripe") { status } }`,
          { storeId },
        ),
      ).checkPaymentAppConnection.status,
    ).toBe('connected');
    expect(
      readData<{ disconnectPaymentApp: string }>(
        await runAs(
          owner,
          `mutation ($storeId: ID!) { disconnectPaymentApp(storeId: $storeId, appId: "stripe") }`,
          { storeId },
        ),
      ).disconnectPaymentApp,
    ).toBe('stripe');
    expect(
      await readPaymentAppConnection(
        createPaymentDeps(createFakePaymentProvider()),
        owner,
        storeId,
        'stripe',
      ),
    ).toBeNull();
  });
});
