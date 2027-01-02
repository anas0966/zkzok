// The platform site's public routes (P5-13): the plans as published, readable from any origin
// without credentials, with the subscribable plans only and never their drafts.
import { listBillingPlans } from '@zkzok/core/billing';
import type { SalesRequest } from '@zkzok/core/platform';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'site-routes-test' });
const submitted: SalesRequest[] = [];
let allowed = true;
const app = buildServer({
  config,
  probes: {},
  site: {
    listPlans: () => listBillingPlans(database),
    sales: {
      submitSalesRequest: (request) => {
        submitted.push(request);
        return Promise.resolve();
      },
      consumeRateLimit: () => Promise.resolve({ allowed, retryAfter: allowed ? null : 60 }),
      siteUrl: 'https://zkzok.example',
    },
  },
});

/**
 * Posts a sales form as a browser does.
 *
 * @param fields - The form's fields.
 * @returns The reply.
 */
function postSalesForm(fields: Record<string, string>) {
  return app.inject({
    method: 'POST',
    url: '/site/v1/sales-requests',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams(fields).toString(),
  });
}

const CONTACT = {
  kind: 'contact',
  locale: 'ar',
  name: 'Lina Haddad',
  email: 'lina@oliveandco.example',
  topic: 'migration',
  website: '',
};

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

describe('the sales forms', () => {
  it('keeps a request and sends the visitor to the thanks page in their language', async () => {
    const reply = await postSalesForm(CONTACT);
    expect(reply.statusCode).toBe(303);
    expect(reply.headers.location).toBe('https://zkzok.example/contact/thanks/');
    expect(submitted.at(-1)).toMatchObject({ name: 'Lina Haddad', replyLanguage: 'ar' });
  });

  it('sends a wrong form back to its page, and never off the site', async () => {
    const count = submitted.length;
    const invalid = await postSalesForm({ ...CONTACT, locale: 'en', email: 'nope' });
    expect(invalid.headers.location).toBe(
      'https://zkzok.example/en/contact/?error=invalid#sales-form',
    );
    const enterprise = await postSalesForm({
      ...CONTACT,
      kind: 'enterprise',
      locale: '//evil.example',
      email: 'nope',
    });
    expect(enterprise.headers.location).toBe(
      'https://zkzok.example/enterprise/?error=invalid#sales-form',
    );
    expect(submitted).toHaveLength(count);
  });

  it('drops a robot’s post as if sent, and refuses past the limit', async () => {
    const count = submitted.length;
    const robot = await postSalesForm({ ...CONTACT, website: 'https://spam.example' });
    expect(robot.headers.location).toBe('https://zkzok.example/contact/thanks/');
    expect(submitted).toHaveLength(count);
    allowed = false;
    const busy = await postSalesForm({ ...CONTACT, kind: 'enterprise', locale: 'en' });
    allowed = true;
    expect(busy.headers.location).toBe(
      'https://zkzok.example/en/enterprise/?error=busy#sales-form',
    );
    expect(submitted).toHaveLength(count);
  });
});
