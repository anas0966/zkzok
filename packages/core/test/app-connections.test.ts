// Stores' connections to apps (P5-06, ADR-0031, ADR-0032), with a payment app: keys checked with the provider before
// anything is saved, kept sealed and never read back, the webhook registered for the store,
// connected again with the saved secret, checked, disconnected; and the shopper's return
// reading the payment (PayPal's approved payment is taken).
import { runInTenantContext } from '@zkzok/db';
import { describe, expect, it } from 'vitest';
import {
  AppError,
  addStoreApp,
  appConnections,
  checkAppConnection,
  connectApp,
  disconnectApp,
  listAppConnections,
  readAppConnection,
} from '../src/modules/apps/index.ts';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import {
  isStoreTakingCards,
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
async function catchAppError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof AppError) return [error.code, error.field];
    throw error;
  }
  throw new Error('Expected an AppError.');
}

describe('connecting a payment app', () => {
  it('checks the keys, registers the store’s webhook and never reads the secret back', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    expect(await readAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    const connected = await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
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
      tx.select().from(appConnections),
    );
    expect(JSON.stringify(row)).not.toContain(TEST_PAYMENT_KEYS.secretKey);
    expect(JSON.stringify(row)).not.toContain('whsec_store');
    expect(await listAppConnections(deps, shop.owner, shop.storeId, 'payments')).toHaveLength(1);
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(true);
  });

  it('saves nothing when the provider refuses the keys, their mode, or cannot be reached', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    const connect = (mode: 'test' | 'live', secretKey: string, publishableKey = 'pk_test_sim_1') =>
      catchAppError(
        connectApp(deps, shop.owner, shop.storeId, 'stripe', {
          mode,
          credentials: { publishableKey, secretKey },
        }),
      );
    expect(await connect('test', 'sk_test_reject_1')).toEqual(['CREDENTIALS_INVALID', undefined]);
    expect(await connect('live', 'sk_test_sim_1')).toEqual(['MODE_MISMATCH', undefined]);
    expect(await connect('test', 'sk_test_down_1')).toEqual(['PROVIDER_UNREACHABLE', undefined]);
    expect(await connect('test', '')).toEqual(['VALIDATION', 'secretKey']);
    expect(await connect('test', 'sk test with spaces')).toEqual(['VALIDATION', 'secretKey']);
    expect(await readAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
  });

  it('refuses an app that is not installed, or a member of another store', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    const other = await createOrderShop();
    const input = { mode: 'test' as const, credentials: TEST_PAYMENT_KEYS };
    expect(
      await catchAppError(connectApp(deps, other.owner, other.storeId, 'stripe', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(
      await catchAppError(connectApp(deps, shop.owner, shop.storeId, 'reviews', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    expect(
      await catchAppError(connectApp(deps, other.owner, shop.storeId, 'stripe', input)),
    ).toEqual(['NOT_FOUND', undefined]);
    await connectApp(deps, shop.owner, shop.storeId, 'stripe', input);
    expect(
      await catchAppError(readAppConnection(deps, other.owner, shop.storeId, 'stripe')),
    ).toEqual(['NOT_FOUND', undefined]);
  });

  it('connects again with the saved secret, replacing the webhook; a new mode needs a new secret', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    const again = await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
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
      await catchAppError(
        connectApp(deps, shop.owner, shop.storeId, 'stripe', {
          mode: 'live',
          credentials: { publishableKey: 'pk_live_sim_1', secretKey: '' },
        }),
      ),
    ).toEqual(['VALIDATION', 'secretKey']);
  });

  it('marks the connection as an error when its keys stop working, and the card option goes', async () => {
    const deps = createPaymentDeps(createFakePaymentProvider());
    const shop = await createInstalledShop();
    await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(await checkAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toMatchObject({
      status: 'connected',
      problem: null,
    });
    const connector = deps.apps('stripe');
    if (!connector) throw new Error('no connector');
    const refusing = () => ({
      ...connector,
      checkCredentials: () => Promise.resolve('invalid' as const),
    });
    const revoked = { ...deps, apps: refusing, connectors: refusing };
    expect(await checkAppConnection(revoked, shop.owner, shop.storeId, 'stripe')).toMatchObject({
      status: 'error',
      problem: 'invalid',
    });
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    const unreachable = () => ({
      ...connector,
      checkCredentials: () => Promise.resolve('unreachable' as const),
    });
    const down = { ...deps, apps: unreachable, connectors: unreachable };
    expect(
      await catchAppError(checkAppConnection(down, shop.owner, shop.storeId, 'stripe')),
    ).toEqual(['PROVIDER_UNREACHABLE', undefined]);
  });

  it('disconnects: the webhook goes at the provider and the keys here', async () => {
    const calls: FakeConnectorCalls = { registered: [], removed: [] };
    const deps = createPaymentDeps(createFakePaymentProvider(), calls);
    const shop = await createInstalledShop();
    await connectApp(deps, shop.owner, shop.storeId, 'stripe', {
      mode: 'test',
      credentials: TEST_PAYMENT_KEYS,
    });
    expect(await disconnectApp(deps, shop.owner, shop.storeId, 'stripe')).toBe('stripe');
    expect(calls.removed).toEqual(['we_1']);
    expect(await readAppConnection(deps, shop.owner, shop.storeId, 'stripe')).toBeNull();
    expect(await isStoreTakingCards(deps, shop.storeId)).toBe(false);
    expect(await catchAppError(disconnectApp(deps, shop.owner, shop.storeId, 'stripe'))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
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

describe('app connections in GraphQL', () => {
  const CONNECT = `mutation ($storeId: ID!, $appId: ID!, $mode: AppMode!, $credentials: [AppCredentialInput!]!) {
    connectApp(storeId: $storeId, appId: $appId, mode: $mode, credentials: $credentials) {
      appId mode status secretHint publicKey
    }
  }`;

  it('connects with the simulator’s keys, reads, checks and disconnects, never answering a secret', async () => {
    const shop = await createInstalledShop();
    const { storeId, owner } = shop;
    expect(
      readData<{ appSetup: unknown }>(
        await runAs(
          owner,
          `query ($storeId: ID!) { appSetup(storeId: $storeId, appId: "paypal") { fields { name secret } currencies } }`,
          { storeId },
        ),
      ).appSetup,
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
    expect(readData<{ connectApp: unknown }>(connected).connectApp).toEqual({
      appId: 'stripe',
      mode: 'test',
      status: 'connected',
      secretHint: TEST_PAYMENT_KEYS.secretKey.slice(-4),
      publicKey: TEST_PAYMENT_KEYS.publishableKey,
    });
    expect(JSON.stringify(connected)).not.toContain(TEST_PAYMENT_KEYS.secretKey);
    const read = readData<{ appConnections: { appId: string; lastEvent: unknown }[] }>(
      await runAs(
        owner,
        `query ($storeId: ID!) {
          appConnections(storeId: $storeId, category: payments) { appId webhookUrl lastEvent { type } }
          appConnection(storeId: $storeId, appId: "stripe") { appId currencies }
        }`,
        { storeId },
      ),
    );
    expect(read.appConnections).toEqual([
      expect.objectContaining({ appId: 'stripe', lastEvent: null }),
    ]);
    expect(
      readData<{ checkAppConnection: { status: string } }>(
        await runAs(
          owner,
          `mutation ($storeId: ID!) { checkAppConnection(storeId: $storeId, appId: "stripe") { status } }`,
          { storeId },
        ),
      ).checkAppConnection.status,
    ).toBe('connected');
    // The "Apps" type gathers the lines written as `store.*` (P5-14); a passing check adds none.
    const apps = await listAuditEvents(client, owner, shop.accountId, {
      visibleStoreIds: null,
      category: 'apps',
      limit: 10,
    });
    expect(apps.events.map((event) => event.action)).toEqual(['store.appConnected']);
    expect(
      readData<{ disconnectApp: string }>(
        await runAs(
          owner,
          `mutation ($storeId: ID!) { disconnectApp(storeId: $storeId, appId: "stripe") }`,
          { storeId },
        ),
      ).disconnectApp,
    ).toBe('stripe');
    expect(
      await readAppConnection(
        createPaymentDeps(createFakePaymentProvider()),
        owner,
        storeId,
        'stripe',
      ),
    ).toBeNull();
  });
});
