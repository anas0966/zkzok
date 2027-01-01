// The platform site's public routes (P5-13): the plans as published, readable from any origin
// without credentials, with the subscribable plans only and never their drafts.
import { listBillingPlans } from '@zkzok/core/billing';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'site-routes-test' });
const app = buildServer({
  config,
  probes: {},
  site: { listPlans: () => listBillingPlans(database) },
});

afterAll(async () => {
  await app.close();
  await closeDatabaseClient(database);
});

describe('the site routes', () => {
  it('answers the published plans to any origin, cached for five minutes', async () => {
    const reply = await app.inject({
      url: '/site/v1/plans',
      headers: { origin: 'https://zkzok.example' },
    });
    expect(reply.statusCode).toBe(200);
    expect(reply.headers['access-control-allow-origin']).toBe('*');
    expect(reply.headers['access-control-allow-credentials']).toBeUndefined();
    expect(reply.headers['cache-control']).toBe('public, max-age=300');
    const { plans } = reply.json<{ plans: { id: string; monthlyCents: number }[] }>();
    expect(plans.map((plan) => plan.id)).toEqual(['basic', 'pro', 'advanced']);
    expect(Object.keys(plans[0] ?? {}).sort()).toEqual([
      'id',
      'locations',
      'monthlyCents',
      'staffSeats',
      'trialDays',
      'yearlyCents',
    ]);
  });
});
