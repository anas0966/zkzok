// The billing gateway's webhook route (docs/tasks/P5-12-billing.md, part 1b): only the
// configured gateway's address is served, the body reaches the handler as sent (its signature
// covers it), and the handler's answer is returned.
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const received: { body: string; signature: string | null }[] = [];
const app = buildServer({
  config,
  probes: {},
  appWebhooks: {
    billing: {
      gatewayId: 'stripe',
      handleWebhook: (headers, body) => {
        received.push({ body, signature: headers.get('stripe-signature') });
        return Promise.resolve(headers.get('stripe-signature') === 'good' ? 'paid' : 'ignored');
      },
    },
  },
});

afterAll(async () => {
  await app.close();
});

describe('the billing webhook route', () => {
  const body = '{"type":"payment_intent.succeeded",  "data":{"object":{"id":"pi_1"}}}';

  it('hands the raw body to the gateway and returns what it did', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/billing/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'good' },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ received: true, result: 'paid' });
    expect(received.at(-1)).toEqual({ body, signature: 'good' });
  });

  it('answers 200 to a webhook that does not hold, and 404 to another gateway', async () => {
    const forged = await app.inject({
      method: 'POST',
      url: '/billing/v1/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 'bad' },
      payload: body,
    });
    expect(forged.json()).toEqual({ received: true, result: 'ignored' });
    const other = await app.inject({
      method: 'POST',
      url: '/billing/v1/webhooks/simulator',
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(other.statusCode).toBe(404);
  });
});
