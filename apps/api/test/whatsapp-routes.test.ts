// Meta's WhatsApp webhook address (P5-10), through Fastify's inject: the setup check answers
// only Meta's verify token; an event without the app's signature, or with a changed body, is
// refused before it is read; a signed event is taken; and the simulator's events route wants
// the verify token and sends its event through the same, signed, address.
import { signMetaWebhookBody } from '@zkzok/core/notifications';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';
import { WHATSAPP_WEBHOOK_PATH } from '../src/whatsapp-routes.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, {
  applicationName: 'api-whatsapp-test',
});
const APP_SECRET = 'a-meta-app-secret-for-tests';
const VERIFY_TOKEN = 'a-verify-token-for-tests';
const app = buildServer({
  config,
  probes: {},
  whatsapp: { database, appSecret: APP_SECRET, verifyToken: VERIFY_TOKEN, simulator: true },
});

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
