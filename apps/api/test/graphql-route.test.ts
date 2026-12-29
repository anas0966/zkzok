// The /graphql route with the real database (pnpm dev:up); the session reader is a stand-in
// keyed by a test header, since sign-in itself is covered by the identity tests.
import { DISABLED_WHATSAPP_SETUP } from '@zkzok/core/notifications';
import { createLocalFieldCipher } from '@zkzok/core/field-cipher';
import { randomUUID } from 'node:crypto';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { readDomainsConfig } from '@zkzok/core/domains';
import { createThemePreviewKey } from '@zkzok/core/online-store';
import { buildServer } from '../src/server.ts';
import { createImgproxyUrlBuilder, createS3MediaStorage } from '@zkzok/core/media';
import { readMediaConfig } from '@zkzok/core/media';
import { createSimulatedIdentityVerifier } from '@zkzok/core/verification';

const mediaConfig = readMediaConfig(process.env);

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const domains = readDomainsConfig({
  STOREFRONT_DOMAIN: 'zkzok.com',
  DOMAIN_DNS: 'local',
});
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'api-graphql-test' });
const app = buildServer({
  config,
  probes: {},
  graphql: {
    readSession: (headers) => {
      const userId = headers.get('x-test-user');
      return Promise.resolve(
        userId
          ? { userId, name: 'Rania', email: `${userId}@api-graphql.test`, locale: 'en' }
          : null,
      );
    },
    database,
    storefrontDomain: 'zkzok.com',
    buildStorefrontUrl: domains.buildStorefrontUrl,
    domains,
    cipher: createLocalFieldCipher(Buffer.alloc(32, 5)),
    paymentApps: { apps: () => null, webhookBaseUrl: 'https://api.zkzok.test' },
    shippingApps: { carriers: () => null },
    messagingApps: { whatsapp: DISABLED_WHATSAPP_SETUP },
    themePreviewKey: createThemePreviewKey(config.AUTH_SECRET),
    trustedOrigins: [config.APP_URL],
    consumeRateLimit: () => Promise.resolve({ allowed: true, retryAfter: null }),
    mailer: { sendMail: () => Promise.resolve(), close: () => undefined },
    appUrl: config.APP_URL,
    media: {
      storage: createS3MediaStorage(mediaConfig.storage),
      urls: createImgproxyUrlBuilder(mediaConfig.imgproxy),
    },
    jobs: { start: () => Promise.resolve(), cancel: () => Promise.resolve() },
    identity: createSimulatedIdentityVerifier('http://127.0.0.1:4320/api/identity-checks'),
  },
});

afterAll(async () => {
  await app.close();
  await closeDatabaseClient(database);
});

// Posts a GraphQL operation as the admin does.
function postGraphql(query: string, headers: Record<string, string> = {}, variables = {}) {
  return app.inject({
    method: 'POST',
    url: '/graphql',
    headers: { 'content-type': 'application/json', origin: config.APP_URL, ...headers },
    payload: JSON.stringify({ query, variables }),
  });
}

describe('/graphql', () => {
  it('needs a session, then serves the viewer and the wizard', async () => {
    const anonymous = await postGraphql('{ viewer { id } }');
    expect(
      anonymous.json<{ errors: { extensions: { code: string } }[] }>().errors[0]?.extensions.code,
    ).toBe('UNAUTHENTICATED');

    const user = randomUUID();
    const created = await postGraphql(
      'mutation ($input: StoreDetailsInput!) { createStore(input: $input) { address setupStep } }',
      { 'x-test-user': user },
      {
        input: {
          name: 'Urban Threads',
          subdomain: `api-${randomUUID().slice(0, 8)}`,
          industry: 'home',
          country: 'AE',
          sellingStage: 'online',
        },
      },
    );
    expect(created.statusCode).toBe(200);
    // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
    expect(created.json()).toMatchObject({ data: { createStore: { setupStep: 'markets' } } });
    const viewer = await postGraphql('{ viewer { id } myStores { id } }', { 'x-test-user': user });
    // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
    expect(viewer.json<{ data: { myStores: unknown[] } }>().data.myStores).toHaveLength(1);
  });

  it('is not served over GET', async () => {
    const response = await app.inject({ method: 'GET', url: '/graphql?query={viewer{id}}' });
    expect(response.statusCode).toBe(404);
  });

  it('refuses a form post and another origin (CSRF)', async () => {
    const form = await app.inject({
      method: 'POST',
      url: '/graphql',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: config.APP_URL },
      payload: 'query=mutation{createStore}',
    });
    expect(form.statusCode).toBe(415);
    const foreign = await postGraphql('{ viewer { id } }', { origin: 'https://evil.example' });
    expect(foreign.statusCode).toBe(403);
  });

  it('refuses oversized queries before running them', async () => {
    const tokens = `{ ${Array.from({ length: 1100 }, () => 'viewer { id }').join(' ')} }`;
    const huge = await postGraphql(tokens, { 'x-test-user': randomUUID() });
    expect(JSON.stringify(huge.json())).toMatch(/token/i);
    const aliases = `{ ${Array.from({ length: 20 }, (_, index) => `a${String(index)}: viewer { id }`).join(' ')} }`;
    const aliased = await postGraphql(aliases, { 'x-test-user': randomUUID() });
    expect(
      aliased.json<{ errors: { extensions: { code: string } }[] }>().errors[0]?.extensions.code,
    ).toBe('QUERY_TOO_COMPLEX');
  });
});
