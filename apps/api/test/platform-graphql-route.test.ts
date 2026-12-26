// The /platform/graphql route (P5-04, ADR-0029) with the real database: only the platform
// admin's origin, JSON only, and a passkey session (a stand-in keyed by a test header; the
// passkey mark itself is covered by the identity tests). Absent without PLATFORM_URL.
import { createLocalFieldCipher } from '@zkzok/core/field-cipher';
import { createS3MediaStorage, readMediaConfig } from '@zkzok/core/media';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const PLATFORM_URL = 'http://ops.test';
const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, {
  applicationName: 'api-platform-graphql-test',
});
const app = buildServer({
  config,
  probes: {},
  platformGraphql: {
    readPasskeySession: (headers) => {
      const userId = headers.get('x-test-passkey-user');
      return Promise.resolve(
        userId ? { userId, name: 'Samer', email: 'samer@ops.test', locale: 'en' } : null,
      );
    },
    database,
    cipher: createLocalFieldCipher(Buffer.alloc(32, 5)),
    storage: createS3MediaStorage(readMediaConfig(process.env).storage),
    platformUrl: PLATFORM_URL,
  },
});
const bare = buildServer({ config, probes: {} });

afterAll(async () => {
  await app.close();
  await bare.close();
  await closeDatabaseClient(database);
});

/**
 * Posts a query to the platform route.
 *
 * @param headers - Extra headers.
 * @param server - The server, the platform one by default.
 * @returns The response.
 */
function postPlatformQuery(headers: Record<string, string>, server = app) {
  return server.inject({
    method: 'POST',
    url: '/platform/graphql',
    headers: { 'content-type': 'application/json', origin: PLATFORM_URL, ...headers },
    payload: { query: '{ platformViewer { id role } }' },
  });
}

describe('/platform/graphql', () => {
  it('refuses another origin, the merchants’ admin included, and a form post', async () => {
    expect((await postPlatformQuery({ origin: config.APP_URL })).statusCode).toBe(403);
    expect((await postPlatformQuery({ 'content-type': 'text/plain' })).statusCode).toBe(415);
  });

  it('needs a passkey session, then staff', async () => {
    const anonymous = await postPlatformQuery({});
    expect(anonymous.json()).toMatchObject({
      errors: [{ extensions: { code: 'UNAUTHENTICATED' } }],
    });
    const stranger = await postPlatformQuery({ 'x-test-passkey-user': crypto.randomUUID() });
    expect(stranger.json()).toMatchObject({ errors: [{ extensions: { code: 'FORBIDDEN' } }] });
  });

  it('is not served without the platform admin’s origin', async () => {
    expect((await postPlatformQuery({}, bare)).statusCode).toBe(404);
  });
});
