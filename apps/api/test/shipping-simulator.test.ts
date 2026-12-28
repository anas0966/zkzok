// The carrier simulator's pages and the shipping webhook route (P5-08), through Fastify's
// inject: a label is a PDF, a tracking number has a page, the event endpoint wants its key
// and sends the store's address a signed event, and the webhook route answers 200, 400 for a
// forged signature and 404 for an app the store has not connected.
import { verifyWebhookSignature } from '@zkzok/app-sdk/connections';
import { createShippingSimulatorKeys, ShippingError } from '@zkzok/core/shipping';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent', SHIPPING_SIMULATOR: 'true' });
const keys = createShippingSimulatorKeys('a-test-secret-of-at-least-32-characters!!');
const STORE_ID = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const delivered: { appId: string; storeId: string; body: string; signature: string }[] = [];
const app = buildServer({
  config,
  probes: {},
  shippingSimulator: {
    ...keys,
    deliverWebhook: (appId, storeId, body, signature) => {
      delivered.push({ appId, storeId, body, signature });
      return Promise.resolve(200);
    },
  },
  appWebhooks: {
    shipping: {
      handleWebhook: (appId, storeId, headers) => {
        if (appId !== 'aramex' || storeId !== STORE_ID) {
          return Promise.reject(new ShippingError('NOT_FOUND'));
        }
        if (headers.get('x-zkzok-signature') !== 'good') {
          return Promise.reject(new ShippingError('INVALID_SIGNATURE'));
        }
        return Promise.resolve('handled');
      },
    },
  },
});

afterAll(async () => {
  await app.close();
});

describe('the carrier simulator', () => {
  it('serves a label as a PDF and a tracking page', async () => {
    const label = await app.inject({
      method: 'GET',
      url: `/shipping-simulator/labels/shp_sim_${'a'.repeat(32)}.pdf`,
    });
    expect(label.statusCode).toBe(200);
    expect(label.headers['content-type']).toBe('application/pdf');
    expect(label.body.startsWith('%PDF-1.4')).toBe(true);
    expect(
      (await app.inject({ method: 'GET', url: '/shipping-simulator/labels/other.pdf' })).statusCode,
    ).toBe(404);
    const page = await app.inject({ method: 'GET', url: '/shipping-simulator/track/SIM1234567' });
    expect(page.body).toContain('SIM1234567');
    expect(
      (await app.inject({ method: 'GET', url: '/shipping-simulator/track/<script>' })).statusCode,
    ).toBe(404);
  });

  it('sends a signed event to the store with its key, and refuses without it', async () => {
    const payload = {
      appId: 'aramex',
      storeId: STORE_ID,
      tracking: { shipmentRef: 'shp_sim_1', status: 'delivered' },
    };
    expect(
      (await app.inject({ method: 'POST', url: '/shipping-simulator/events', payload })).statusCode,
    ).toBe(401);
    const sent = await app.inject({
      method: 'POST',
      url: '/shipping-simulator/events',
      headers: { authorization: `Bearer ${keys.apiKey}` },
      payload,
    });
    expect(sent.json()).toEqual({ delivered: true, status: 200 });
    const [event] = delivered;
    expect(event).toMatchObject({ appId: 'aramex', storeId: STORE_ID });
    expect(
      verifyWebhookSignature(keys.webhookSecret, event?.body ?? '', event?.signature ?? null),
    ).toBe(true);
    expect(JSON.parse(event?.body ?? '{}')).toMatchObject({
      type: 'shipment.delivered',
      tracking: { shipmentRef: 'shp_sim_1', status: 'delivered' },
    });
    const remitted = await app.inject({
      method: 'POST',
      url: '/shipping-simulator/events',
      headers: { authorization: `Bearer ${keys.apiKey}` },
      payload: {
        appId: 'aramex',
        storeId: STORE_ID,
        remittance: { currency: 'JOD', shipments: [{ shipmentRef: 'shp_sim_1', amount: 25_000 }] },
      },
    });
    expect(remitted.statusCode).toBe(200);
    expect(JSON.parse(delivered[1]?.body ?? '{}')).toMatchObject({
      type: 'remittance.paid',
      remittance: { amount: 25_000, currency: 'JOD' },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/shipping-simulator/events',
          headers: { authorization: `Bearer ${keys.apiKey}` },
          payload: { appId: 'aramex', storeId: STORE_ID },
        })
      ).statusCode,
    ).toBe(400);
  });
});

describe('the shipping webhook route', () => {
  it('answers 200, 400 for a forged signature and 404 for an unknown app', async () => {
    const post = (appId: string, signature: string) =>
      app.inject({
        method: 'POST',
        url: `/shipping/v1/webhooks/${appId}/${STORE_ID}`,
        headers: { 'content-type': 'application/json', 'x-zkzok-signature': signature },
        payload: '{"id":"evt_1"}',
      });
    expect((await post('aramex', 'good')).json()).toEqual({ received: true, result: 'handled' });
    expect((await post('aramex', 'forged')).statusCode).toBe(400);
    expect((await post('dhl', 'good')).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/payments/v1/webhooks/stripe/x',
          headers: { 'content-type': 'application/json' },
          payload: '{}',
        })
      ).statusCode,
    ).toBe(404);
  });
});
