// Meta's WhatsApp webhook address (P5-10), through Fastify's inject: the setup check answers
// only Meta's verify token; an event without the app's signature, or with a changed body, is
// refused before it is read; a signed event is taken; and the simulator's events route wants
// the verify token and sends its event through the same, signed, address. The connect window
// (part 2) is the simulator's stand-in or Meta's SDK page, each under its own policy.
import { signMetaWebhookBody } from '@zkzok/core/notifications';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';
import { WHATSAPP_SIGNUP_PATH, WHATSAPP_WEBHOOK_PATH } from '../src/whatsapp-routes.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, {
  applicationName: 'api-whatsapp-test',
});
const APP_SECRET = 'a-meta-app-secret-for-tests';
const VERIFY_TOKEN = 'a-verify-token-for-tests';
const app = buildServer({
  config,
  probes: {},
  whatsapp: {
    database,
    appSecret: APP_SECRET,
    verifyToken: VERIFY_TOKEN,
    simulator: true,
    signup: { appId: 'simulator', configId: 'simulator', simulated: true },
    apiVersion: 'v26.0',
  },
});

/**
 * Builds a server whose connect window is Meta's, or none.
 *
 * @param signup - Meta's app, or `null`.
 * @returns The server.
 */
function buildMetaServer(signup: { appId: string; configId: string } | null) {
  return buildServer({
    config,
    probes: {},
    whatsapp: {
      database,
      appSecret: APP_SECRET,
      verifyToken: VERIFY_TOKEN,
      simulator: false,
      signup: signup && { ...signup, simulated: false },
      apiVersion: 'v26.0',
    },
  });
}

/** A state as the admin makes it. */
const STATE = 'aB3dE5fG7hJ9kL1mN3pQ5r';

afterAll(async () => {
  await app.close();
  await closeDatabaseClient(database);
});

/** An event about an account no store connected: taken, changing nothing. */
const EVENT = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ id: '999999999999', changes: [{ field: 'messages', value: { statuses: [] } }] }],
});

describe('Meta’s WhatsApp webhook', () => {
  it('answers the setup check with the challenge, only for the verify token', async () => {
    const check = (token: string) =>
      app.inject({
        method: 'GET',
        url: WHATSAPP_WEBHOOK_PATH,
        query: {
          'hub.mode': 'subscribe',
          'hub.verify_token': token,
          'hub.challenge': '1158201444',
        },
      });
    const answered = await check(VERIFY_TOKEN);
    expect(answered.statusCode).toBe(200);
    expect(answered.body).toBe('1158201444');
    expect((await check('wrong-token')).statusCode).toBe(403);
  });

  it('refuses an unsigned or changed event, and takes a signed one', async () => {
    const send = (body: string, signature?: string) =>
      app.inject({
        method: 'POST',
        url: WHATSAPP_WEBHOOK_PATH,
        headers: {
          'content-type': 'application/json',
          ...(signature ? { 'x-hub-signature-256': signature } : {}),
        },
        payload: body,
      });
    expect((await send(EVENT)).statusCode).toBe(400);
    expect((await send(`${EVENT} `, signMetaWebhookBody(APP_SECRET, EVENT))).statusCode).toBe(400);
    const taken = await send(EVENT, signMetaWebhookBody(APP_SECRET, EVENT));
    expect(taken.statusCode).toBe(200);
    expect(taken.json()).toEqual({ received: true, deliveries: 0, templates: 0 });
  });

  it('lets the simulator send its events only with the verify token', async () => {
    const simulate = (authorization: string, body: unknown) =>
      app.inject({
        method: 'POST',
        url: '/whatsapp-simulator/events',
        headers: { 'content-type': 'application/json', authorization },
        payload: JSON.stringify(body),
      });
    expect((await simulate('Bearer wrong', { account: '1' })).statusCode).toBe(401);
    expect((await simulate(`Bearer ${VERIFY_TOKEN}`, { account: 'x' })).statusCode).toBe(400);
    const sent = await simulate(`Bearer ${VERIFY_TOKEN}`, {
      account: '999999999999',
      templates: 'APPROVED',
      statuses: [{ id: 'wamid.unknown', status: 'read' }],
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toEqual({ received: true, deliveries: 0, templates: 0 });
  });
});

describe('the connect window', () => {
  it('stands in for Meta with the simulator, loading nothing from elsewhere', async () => {
    const page = await app.inject({
      method: 'GET',
      url: WHATSAPP_SIGNUP_PATH,
      query: { state: STATE, lang: 'ar' },
    });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    const policy = String(page.headers['content-security-policy']);
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain('facebook');
    expect(page.body).toContain('dir="rtl"');
    expect(page.body).toContain('signup-finish');
    expect(page.body).toMatch(/"code":"sim_[0-9a-f]{32}"/u);
    expect(page.body).toContain(`"state":"${STATE}"`);
    expect(page.body).not.toContain('connect.facebook.net');
  });

  it('loads Meta’s SDK only in its own page, and refuses a bad state or a missing app', async () => {
    const meta = buildMetaServer({ appId: '123456', configId: '654321' });
    const page = await meta.inject({
      method: 'GET',
      url: WHATSAPP_SIGNUP_PATH,
      query: { state: STATE, lang: 'en' },
    });
    expect(page.statusCode).toBe(200);
    const policy = String(page.headers['content-security-policy']);
    expect(policy).toMatch(/script-src 'nonce-[\w+/=]+' https:\/\/connect\.facebook\.net/u);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(page.body).toContain('https://connect.facebook.net/en_US/sdk.js');
    expect(page.body).toContain('"configId":"654321"');
    expect(page.body).toContain('lang="en"');
    expect(
      (await meta.inject({ method: 'GET', url: WHATSAPP_SIGNUP_PATH, query: { state: '<x>' } }))
        .statusCode,
    ).toBe(400);
    await meta.close();
    const none = buildMetaServer(null);
    expect(
      (await none.inject({ method: 'GET', url: WHATSAPP_SIGNUP_PATH, query: { state: STATE } }))
        .statusCode,
    ).toBe(404);
    await none.close();
  });
});
