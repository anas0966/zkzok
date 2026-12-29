// A store's own WhatsApp number (docs/tasks/P5-10-whatsapp.md, part 1; ADR-0033), against the
// simulated Graph: Embedded Signup's code exchanged, the number registered and the account
// subscribed, nothing saved when Meta refuses; the platform's templates submitted, edited again
// once rejected; Meta's signed webhook approving them and moving each send forward only; and
// the store's messages from its own number (with the link button) once approved, the platform's
// number refusing marketing.
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AppError, addStoreApp, connectApp } from '../src/modules/apps/index.ts';
import {
  NotificationSendError,
  createMetaWhatsappChannel,
  createSimulatedMetaGraph,
  createStoreWhatsappChannel,
  createWhatsappConnector,
  handleWhatsappWebhook,
  notificationSends,
  readLinkSuffix,
  readMetaWebhookChallenge,
  sendNotification,
  signMetaWebhookBody,
  submitWhatsappTemplates,
  verifyMetaWebhookSignature,
  whatsappTemplates,
  type NotificationChannel,
  type NotificationMessage,
  type SimulatedMetaGraph,
  buildSimulatedWhatsappWebhook,
  SIMULATED_LATEST_MESSAGE,
} from '../src/modules/notifications/index.ts';
import { createOrderShop, type OrderShop } from './order-harness.ts';
import { TEST_CIPHER } from './payment-harness.ts';
import { readData, runAs } from './graphql-harness.ts';
import { client } from './store-harness.ts';

/** The Meta app's secret in these tests. */
const APP_SECRET = 'a-meta-app-secret-for-tests';

/** The store's address the templates' link buttons point at. */
const STORE_ORIGIN = 'https://urban.zkzok.test';

/**
 * Builds the connector over a fresh simulated Graph.
 *
 * @returns The simulator and the connection dependencies.
 */
function createWhatsappDeps(): {
  readonly graph: SimulatedMetaGraph;
  readonly deps: Parameters<typeof connectApp>[0];
} {
  const graph = createSimulatedMetaGraph();
  const connector = createWhatsappConnector({
    apiVersion: 'v26.0',
    fetcher: graph.fetch,
    appId: '1',
    appSecret: APP_SECRET,
  });
  return {
    graph,
    deps: {
      database: client,
      cipher: TEST_CIPHER,
      webhookBaseUrl: 'https://api.zkzok.test',
      connectors: (appId) => (appId === 'whatsapp' ? connector : null),
    },
  };
}

/** A unique WhatsApp account and number per shop, as Meta's ids are. */
let nextAccount = Date.now();

/**
 * A shop with WhatsApp Business installed and its number connected.
 *
 * @param deps - The connection dependencies.
 * @returns The shop and its account's id.
 */
async function createConnectedShop(
  deps: Parameters<typeof connectApp>[0],
): Promise<OrderShop & { readonly wabaId: string; readonly phoneNumberId: string }> {
  const shop = await createOrderShop();
  await addStoreApp(client, shop.owner, shop.storeId, 'whatsapp', 'free');
  nextAccount += 2;
  const wabaId = String(nextAccount);
  const phoneNumberId = String(nextAccount + 1);
  await connectApp(deps, shop.owner, shop.storeId, 'whatsapp', {
    mode: 'live',
    credentials: { code: 'sim_signup_ok', wabaId, phoneNumberId },
  });
  return { ...shop, wabaId, phoneNumberId };
}

/**
 * Sends a webhook body as Meta would, signed.
 *
 * @param body - The body.
 * @returns What it changed.
 */
async function deliverMetaWebhook(body: unknown) {
  const text = JSON.stringify(body);
  expect(verifyMetaWebhookSignature(APP_SECRET, signMetaWebhookBody(APP_SECRET, text), text)).toBe(
    true,
  );
  return handleWhatsappWebhook(client, text);
}

/**
 * Reads the store's templates by name and language.
 *
 * @param storeId - The store.
 * @returns The rows.
 */
function readTemplates(storeId: string) {
  return runInTenantContext(client, { storeId }, (tx) => tx.select().from(whatsappTemplates));
}

describe('connecting a store’s own number', () => {
  it('exchanges the code, registers the number and subscribes, keeping the token sealed', async () => {
    const { graph, deps } = createWhatsappDeps();
    const shop = await createConnectedShop(deps);
    expect(graph.state.registered.get(shop.phoneNumberId)).toMatch(/^\d{6}$/u);
    expect(graph.state.subscribed.has(shop.wabaId)).toBe(true);
    const view = readData<{ appConnection: { publicKey: string; secretHint: string } }>(
      await runAs(
        shop.owner,
        `query ($storeId: ID!) { appConnection(storeId: $storeId, appId: "whatsapp") { publicKey secretHint } }`,
        { storeId: shop.storeId },
      ),
    );
    expect(view.appConnection.publicKey).toBe('+962 79 000 0000');
    expect(view.appConnection.secretHint).toHaveLength(4);
  });

  it('saves nothing for an expired code, a malformed account, or an account another store has', async () => {
    const { deps } = createWhatsappDeps();
    const shop = await createOrderShop();
    await addStoreApp(client, shop.owner, shop.storeId, 'whatsapp', 'free');
    const connect = (code: string, wabaId: string) =>
      connectApp(deps, shop.owner, shop.storeId, 'whatsapp', {
        mode: 'live',
        credentials: { code, wabaId, phoneNumberId: '42' },
      });
    await expect(connect('sim_expired', '41')).rejects.toMatchObject({
      code: 'CREDENTIALS_INVALID',
    });
    await expect(connect('sim_ok', 'not-an-id')).rejects.toBeInstanceOf(AppError);
    const other = await createConnectedShop(deps);
    await expect(connect('sim_ok', other.wabaId)).rejects.toThrow();
    const view = readData<{ appConnection: null }>(
      await runAs(
        shop.owner,
        `query ($storeId: ID!) { appConnection(storeId: $storeId, appId: "whatsapp") { appId } }`,
        { storeId: shop.storeId },
      ),
    );
    expect(view.appConnection).toBeNull();
  });
});

describe('the platform’s templates in the store’s account', () => {
  it('submits each template in both languages, then edits a rejected one again', async () => {
    const { graph, deps } = createWhatsappDeps();
    const shop = await createConnectedShop(deps);
    const views = await submitWhatsappTemplates(
      {
        database: client,
        cipher: TEST_CIPHER,
        graph: { apiVersion: 'v26.0', fetcher: graph.fetch },
      },
      shop.storeId,
      STORE_ORIGIN,
    );
    expect(views).toHaveLength(10);
    expect(new Set(views.map((view) => view.status))).toEqual(new Set(['pending']));
    expect(views[0]).toMatchObject({ name: 'order_confirmed', language: 'ar' });
    // Meta rejects them all; submitted again, each is edited, not created twice.
    await deliverMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: shop.wabaId,
          changes: [...graph.state.templates.keys()].map((id) => ({
            field: 'message_template_status_update',
            value: { event: 'REJECTED', message_template_id: id, reason: 'INVALID_FORMAT' },
          })),
        },
      ],
    });
    const rejected = await readTemplates(shop.storeId);
    expect(
      rejected.every((row) => row.status === 'rejected' && row.reason === 'INVALID_FORMAT'),
    ).toBe(true);
    const created = graph.state.templates.size;
    const again = await submitWhatsappTemplates(
      {
        database: client,
        cipher: TEST_CIPHER,
        graph: { apiVersion: 'v26.0', fetcher: graph.fetch },
      },
      shop.storeId,
      STORE_ORIGIN,
    );
    expect(graph.state.templates.size).toBe(created);
    expect(again.every((view) => view.status === 'pending' && view.reason === null)).toBe(true);
  });

  it('lists them through GraphQL for the store’s people', async () => {
    const { graph, deps } = createWhatsappDeps();
    const shop = await createConnectedShop(deps);
    await submitWhatsappTemplates(
      {
        database: client,
        cipher: TEST_CIPHER,
        graph: { apiVersion: 'v26.0', fetcher: graph.fetch },
      },
      shop.storeId,
      STORE_ORIGIN,
    );
    const result = readData<{
      whatsappTemplates: { message: string; name: string; status: string }[];
      whatsappSignup: { simulated: boolean } | null;
    }>(
      await runAs(
        shop.owner,
        `query ($storeId: ID!) {
          whatsappTemplates(storeId: $storeId) { message name status }
          whatsappSignup(storeId: $storeId) { simulated }
        }`,
        { storeId: shop.storeId },
      ),
    );
    expect(result.whatsappTemplates).toHaveLength(10);
    // Each template says which store message it carries (screen 47's badge).
    expect(result.whatsappTemplates[0]).toMatchObject({
      message: 'orderConfirmation',
      name: 'order_confirmed',
    });
    expect(
      result.whatsappTemplates.find((template) => template.name === 'cart_reminder')?.message,
    ).toBe('abandonedCheckout');
    expect(result.whatsappSignup).toEqual({ simulated: true });
  });
});

describe('Meta’s webhook', () => {
  it('answers Meta’s setup check only with the verify token', () => {
    const query = { 'hub.mode': 'subscribe', 'hub.challenge': '1158201444' };
    expect(
      readMetaWebhookChallenge('a-verify-token-1234', {
        ...query,
        'hub.verify_token': 'a-verify-token-1234',
      }),
    ).toBe('1158201444');
    expect(
      readMetaWebhookChallenge('a-verify-token-1234', { ...query, 'hub.verify_token': 'wrong' }),
    ).toBeNull();
    expect(readMetaWebhookChallenge('', { ...query, 'hub.verify_token': '' })).toBeNull();
  });

  it('refuses a body signed with another secret, or changed', () => {
    const body = '{"object":"whatsapp_business_account"}';
    expect(verifyMetaWebhookSignature(APP_SECRET, signMetaWebhookBody('other', body), body)).toBe(
      false,
    );
    expect(
      verifyMetaWebhookSignature(APP_SECRET, signMetaWebhookBody(APP_SECRET, body), `${body} `),
    ).toBe(false);
    expect(verifyMetaWebhookSignature(APP_SECRET, null, body)).toBe(false);
  });

  it('leaves an account no store connected, and a field it does not use', async () => {
    const result = await deliverMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '999999999999',
          changes: [
            {
              field: 'message_template_status_update',
              value: { event: 'APPROVED', message_template_id: '1' },
            },
            { field: 'account_update', value: {} },
          ],
        },
      ],
    });
    expect(result).toEqual({ deliveries: 0, templates: 0 });
  });
});

describe('which number sends a store’s message', () => {
  /**
   * A platform channel that records what it was asked to send.
   *
   * @returns The channel and its messages.
   */
  function createPlatformChannel(): { channel: NotificationChannel; sent: NotificationMessage[] } {
    const sent: NotificationMessage[] = [];
    return {
      sent,
      channel: {
        name: 'whatsapp',
        send: (message) => {
          sent.push(message);
          return Promise.resolve({ providerMessageId: `wamid.platform${String(sent.length)}` });
        },
      },
    };
  }

  it('sends from the store’s number once its template is approved, with the link button, and tracks delivery', async () => {
    const { graph, deps } = createWhatsappDeps();
    const shop = await createConnectedShop(deps);
    const graphOptions = { apiVersion: 'v26.0', fetcher: graph.fetch };
    await submitWhatsappTemplates(
      { database: client, cipher: TEST_CIPHER, graph: graphOptions },
      shop.storeId,
      STORE_ORIGIN,
    );
    const platform = createPlatformChannel();
    const whatsapp = createStoreWhatsappChannel(platform.channel, {
      database: client,
      cipher: TEST_CIPHER,
      buildStoreChannel: (number) =>
        createMetaWhatsappChannel({
          apiVersion: 'v26.0',
          phoneNumberId: number.phoneNumberId,
          accessToken: number.businessToken,
          fetcher: graph.fetch,
        }),
    });
    const send = () =>
      sendNotification(
        { client, channels: [whatsapp] },
        {
          storeId: shop.storeId,
          purpose: 'orderConfirmation',
          recipient: { phone: '+962791234567' },
          channels: ['whatsapp'],
          message: {
            locale: 'en',
            text: 'Order #1042 is confirmed.',
            whatsappTemplate: {
              name: 'order_confirmed',
              language: 'en',
              parameters: ['Urban Threads', '#1042', `${STORE_ORIGIN}/orders/1042?t=abc`],
            },
          },
        },
      );
    // Still pending at Meta: the platform's number sends it.
    await send();
    expect(platform.sent).toHaveLength(1);
    expect(graph.state.messages).toHaveLength(0);
    // Approved: the store's own number, with the button's page.
    await deliverMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: shop.wabaId,
          changes: [...graph.state.templates.keys()].map((id) => ({
            field: 'message_template_status_update',
            value: { event: 'APPROVED', message_template_id: id, reason: 'NONE' },
          })),
        },
      ],
    });
    const result = await send();
    expect(platform.sent).toHaveLength(1);
    expect(graph.state.messages.at(-1)).toMatchObject({
      phoneNumberId: shop.phoneNumberId,
      body: {
        template: {
          name: 'order_confirmed',
          components: [
            { type: 'body' },
            { type: 'button', sub_type: 'url', parameters: [{ text: 'orders/1042?t=abc' }] },
          ],
        },
      },
    });
    // Meta reports it delivered then read; a late "delivered" does not move it back.
    const report = (status: string) =>
      deliverMetaWebhook({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: shop.wabaId,
            changes: [
              {
                field: 'messages',
                value: {
                  statuses: [{ id: result.providerMessageId, status, timestamp: '1798500000' }],
                },
              },
            ],
          },
        ],
      });
    expect(await report('delivered')).toEqual({ deliveries: 1, templates: 0 });
    expect(await report('read')).toEqual({ deliveries: 1, templates: 0 });
    expect(await report('delivered')).toEqual({ deliveries: 0, templates: 0 });
    const [row] = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .select()
        .from(notificationSends)
        .where(eq(notificationSends.providerMessageId, result.providerMessageId)),
    );
    expect(row?.deliveryStatus).toBe('read');
    // The simulator's `latest` stands for this message (tests cannot know local ids).
    const simulated = await buildSimulatedWhatsappWebhook(client, {
      account: shop.wabaId,
      statuses: [{ id: SIMULATED_LATEST_MESSAGE, status: 'read' }],
    });
    expect(simulated).toContain(`"id":"${result.providerMessageId}"`);
    // The app's page lists it, masked, with what Meta reported.
    const sends = readData<{
      whatsappSends: { purpose: string; recipientMask: string; deliveryStatus: string | null }[];
    }>(
      await runAs(
        shop.owner,
        `query ($storeId: ID!) {
          whatsappSends(storeId: $storeId) { purpose recipientMask status deliveryStatus }
        }`,
        { storeId: shop.storeId },
      ),
    ).whatsappSends;
    expect(sends[0]).toMatchObject({ purpose: 'orderConfirmation', deliveryStatus: 'read' });
    expect(sends[0]?.recipientMask).toContain('•');
  });

  it('refuses marketing on the platform’s number, so the next channel takes it', async () => {
    const platform = createPlatformChannel();
    const whatsapp = createStoreWhatsappChannel(platform.channel, {
      database: client,
      cipher: TEST_CIPHER,
      buildStoreChannel: () => platform.channel,
    });
    const shop = await createOrderShop();
    await expect(
      whatsapp.send({
        to: '+962791234567',
        storeId: shop.storeId,
        purpose: 'abandonedCheckout',
        locale: 'en',
        text: 'Your cart is waiting.',
        whatsappTemplate: { name: 'cart_reminder', language: 'en', parameters: ['Urban', 'x'] },
      }),
    ).rejects.toEqual(new NotificationSendError('whatsapp_platform_marketing', true));
    expect(platform.sent).toHaveLength(0);
  });

  it('reads a page’s path for the link button', () => {
    expect(readLinkSuffix('https://urban.example.com/orders/1042?t=abc')).toBe('orders/1042?t=abc');
    expect(readLinkSuffix('not a url')).toBe('');
  });
});
