// The billing gateway's simulator page (docs/tasks/P5-12-billing.md, part 2): the test cards
// for an account, a card chosen returns to the admin only with a setup the gateway accepts, and
// the bank's question for a charge, answered through the billing webhook's own path.
import { createSimulatedBillingGateway } from '@zkzok/core/billing';
import { createDatabaseClient, closeDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent', PAYMENT_SIMULATOR: 'true' });
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'billing-sim-test' });
const gateway = createSimulatedBillingGateway({
  secret: 'a-test-secret-of-at-least-32-characters!!',
  pageUrl: 'http://localhost:4320/api/billing-simulator',
});
const app = buildServer({
  config,
  probes: {},
  billingSimulator: {
    database,
    gateway,
    notify: () => Promise.resolve(),
    appUrl: 'http://localhost:4320',
  },
});
const ACCOUNT = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const BACK = 'http://localhost:4320/s/1/settings/billing';

afterAll(async () => {
  await app.close();
  await closeDatabaseClient(database);
});

describe('the billing simulator', () => {
  it('lists the test cards and returns to the admin with a setup the gateway accepts', async () => {
    const page = await app.inject({
      url: `/billing-simulator?account=${ACCOUNT}&return=${encodeURIComponent(BACK)}`,
    });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('•••• 4242');
    expect(page.body).toContain('insufficient_funds');
    // Its own policy: no request upgrade, which WebKit applies to http://localhost (P5-16).
    const policy = String(page.headers['content-security-policy']);
    expect(policy).toContain("form-action 'self'");
    expect(policy).not.toContain('upgrade-insecure-requests');
    const chosen = await app.inject({
      method: 'POST',
      url: '/billing-simulator/cards',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ account: ACCOUNT, return: BACK, digits: '4242' }).toString(),
    });
    expect(chosen.statusCode).toBe(303);
    const back = new URL(chosen.headers.location ?? '');
    expect(back.origin + back.pathname).toBe(BACK);
    const card = await gateway.readCardSetup(back.searchParams.get('setup') ?? '', ACCOUNT);
    expect(card).toMatchObject({ last4: '4242' });
  });

  it('returns nowhere but the admin', async () => {
    const elsewhere = 'https://evil.test/steal';
    const page = await app.inject({
      url: `/billing-simulator?account=${ACCOUNT}&return=${encodeURIComponent(elsewhere)}`,
    });
    expect(page.statusCode).toBe(400);
    const chosen = await app.inject({
      method: 'POST',
      url: '/billing-simulator/cards',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        account: ACCOUNT,
        return: elsewhere,
        digits: '4242',
      }).toString(),
    });
    expect(chosen.statusCode).toBe(400);
  });

  it('asks the bank’s question and answers it through the webhook’s path', async () => {
    const ref = `ch_sim_${'a'.repeat(24)}`;
    const page = await app.inject({ url: `/billing-simulator?confirm=${ref}` });
    expect(page.body).toContain('Confirm payment');
    const answered = await app.inject({
      method: 'POST',
      url: '/billing-simulator/confirm',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ confirm: ref, status: 'succeeded' }).toString(),
    });
    // No such charge here: the webhook's path found nothing to settle.
    expect(answered.body).toContain('Payment unknown');
  });
});
