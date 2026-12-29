// The WhatsApp numbers' smaller parts (docs/tasks/P5-10-whatsapp.md, part 1): Meta's template
// statuses read as the platform's; the setup chosen from the environment (Meta's app, the
// simulator, or none); the connector's refusals (a token Meta refuses, Graph out of reach);
// a webhook body that is not Meta's; and a template Meta refuses to take, kept to try again.
import { describe, expect, it } from 'vitest';
import {
  DISABLED_WHATSAPP_SETUP,
  MetaGraphError,
  buildWhatsappTemplateRequest,
  createSimulatedMetaGraph,
  createWhatsappConnector,
  createWhatsappSetup,
  handleWhatsappWebhook,
  PLATFORM_WHATSAPP_TEMPLATES,
  readNotificationsConfig,
  readWhatsappNumberCredentials,
  readWhatsappTemplateStatus,
  requestMetaGraph,
} from '../src/modules/notifications/index.ts';
import { client } from './store-harness.ts';

/** A number's credentials as they are sealed. */
const NUMBER = {
  businessToken: 'EAAsimtoken1234',
  wabaId: '41',
  phoneNumberId: '42',
  displayPhoneNumber: '+962 79 000 0000',
  verifiedName: 'Urban',
  pin: '123456',
};

describe('Meta’s template statuses', () => {
  it('reads each as the platform’s, and anything unknown as pending', () => {
    expect(
      ['APPROVED', 'REINSTATED', 'FLAGGED', 'REJECTED', 'PAUSED', 'DISABLED', 'ARCHIVED'].map(
        (status) => readWhatsappTemplateStatus(status),
      ),
    ).toEqual(['approved', 'approved', 'approved', 'rejected', 'paused', 'disabled', 'disabled']);
    expect(readWhatsappTemplateStatus('IN_APPEAL')).toBe('pending');
    expect(readWhatsappTemplateStatus(undefined)).toBe('pending');
  });

  it('builds a template with its examples and the link button after the store’s address', () => {
    const request = buildWhatsappTemplateRequest(
      PLATFORM_WHATSAPP_TEMPLATES.abandonedCheckout,
      'ar',
      'https://urban.example.com/',
    );
    expect(request).toMatchObject({
      name: 'cart_reminder',
      category: 'marketing',
      language: 'ar',
      components: [
        { type: 'body', example: { body_text: [['Urban Threads', expect.any(String)]] } },
        {
          type: 'buttons',
          buttons: [
            {
              type: 'url',
              text: 'أكمل الطلب',
              url: 'https://urban.example.com/{{1}}',
              example: ['https://urban.example.com/cart/recover'],
            },
          ],
        },
      ],
    });
  });
});

describe('the WhatsApp setup', () => {
  it('uses Meta’s app when its id and secret are set, the simulator locally, and none otherwise', () => {
    const meta = createWhatsappSetup(
      readNotificationsConfig({
        WHATSAPP_PROVIDER: 'meta',
        WHATSAPP_API_VERSION: 'v26.0',
        WHATSAPP_PHONE_NUMBER_ID: '1',
        WHATSAPP_ACCESS_TOKEN: 'a-platform-token-of-twenty',
        WHATSAPP_APP_ID: '123',
        WHATSAPP_APP_SECRET: 'a-meta-app-secret-1',
        WHATSAPP_SIGNUP_CONFIG_ID: '456',
        WHATSAPP_VERIFY_TOKEN: 'a-verify-token-of-sixteen',
      }),
      'a-test-secret-of-at-least-32-characters!!',
    );
    expect(meta.connector).not.toBeNull();
    expect(meta.signup).toEqual({ appId: '123', configId: '456', simulated: false });
    expect(meta.verifyToken).toBe('a-verify-token-of-sixteen');
    const local = createWhatsappSetup(
      readNotificationsConfig({ WHATSAPP_PROVIDER: 'local' }),
      'a-test-secret-of-at-least-32-characters!!',
    );
    expect(local.signup?.simulated).toBe(true);
    expect(local.appSecret).toHaveLength(64);
    const none = createWhatsappSetup(
      readNotificationsConfig({
        WHATSAPP_PROVIDER: 'meta',
        WHATSAPP_API_VERSION: 'v26.0',
        WHATSAPP_PHONE_NUMBER_ID: '1',
        WHATSAPP_ACCESS_TOKEN: 'a-platform-token-of-twenty',
      }),
      'a-test-secret-of-at-least-32-characters!!',
    );
    expect(none).toMatchObject({ ...DISABLED_WHATSAPP_SETUP, graph: { apiVersion: 'v26.0' } });
  });
});

describe('the WhatsApp connector', () => {
  it('reads sealed credentials, and none without the token, account or number', () => {
    expect(readWhatsappNumberCredentials(NUMBER)).toEqual(NUMBER);
    expect(readWhatsappNumberCredentials({ ...NUMBER, businessToken: '' })).toBeNull();
  });

  it('refuses a token Meta refuses, and says when Graph is out of reach', async () => {
    const graph = createSimulatedMetaGraph();
    const connector = createWhatsappConnector({
      apiVersion: 'v26.0',
      fetcher: graph.fetch,
      appId: '1',
      appSecret: 'secret',
    });
    expect(await connector.checkCredentials(NUMBER, 'live')).toBeNull();
    expect(await connector.checkCredentials({ ...NUMBER, businessToken: 'other' }, 'live')).toBe(
      'invalid',
    );
    expect(await connector.checkCredentials({}, 'live')).toBe('invalid');
    await connector.removeWebhook(NUMBER, 'live', '41');
    expect(graph.state.subscribed.has('41')).toBe(false);
    await expect(connector.registerWebhook({}, 'live', '')).rejects.toBeInstanceOf(MetaGraphError);
    const offline = createWhatsappConnector({
      apiVersion: 'v26.0',
      fetcher: () => Promise.reject(new Error('offline')),
      appId: '1',
      appSecret: 'secret',
    });
    expect(await offline.checkCredentials(NUMBER, 'live')).toBe('unreachable');
    expect(
      await offline.exchangeCredentials?.(
        { code: 'sim_ok', wabaId: '41', phoneNumberId: '42' },
        'live',
      ),
    ).toBe('unreachable');
    expect(connector.readDashboardUrl('live')).toMatch(/^https:\/\/business\.facebook\.com\//u);
  });

  it('reads Graph’s refusals and answers that are not JSON', async () => {
    const answer = (body: string, status: number) => () =>
      Promise.resolve(new Response(body, { status }));
    await expect(
      requestMetaGraph(
        { apiVersion: 'v26.0', fetcher: answer('not json', 502) },
        { method: 'GET', path: '/1' },
      ),
    ).rejects.toMatchObject({ code: null, status: 502 });
    await expect(
      requestMetaGraph(
        { apiVersion: 'v26.0', fetcher: answer('{"error":{"code":190}}', 200) },
        { method: 'GET', path: '/1' },
      ),
    ).rejects.toMatchObject({ code: 190, status: 400 });
    expect(new MetaGraphError(null, 503).isUnreachable()).toBe(true);
    expect(new MetaGraphError(100, 400).isUnreachable()).toBe(false);
  });
});

describe('a webhook that is not Meta’s', () => {
  it('changes nothing for a body that is not JSON, another object, or statuses without an id', async () => {
    expect(await handleWhatsappWebhook(client, 'not json')).toEqual({
      deliveries: 0,
      templates: 0,
    });
    expect(await handleWhatsappWebhook(client, '{"object":"page"}')).toEqual({
      deliveries: 0,
      templates: 0,
    });
    expect(
      await handleWhatsappWebhook(
        client,
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: 41,
              changes: [
                { field: 'messages' },
                { field: 'messages', value: { statuses: [{ status: 'read' }] } },
                { field: 'message_template_status_update', value: { event: 'APPROVED' } },
              ],
            },
          ],
        }),
      ),
    ).toEqual({ deliveries: 0, templates: 0 });
  });
});
