// Identity routes with the real PostgreSQL and Valkey (pnpm dev:up), a fake mailer
// (docs/tasks/P1-02-identity.md).
import { randomUUID } from 'node:crypto';
import { MOBILE_APP_ORIGIN, createIdentityAuth } from '@zkzok/core/identity';
import type { Mailer, OutgoingEmail } from '@zkzok/core/mail';
import { readInvitedEmail } from '@zkzok/core/team';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { afterAll, describe, expect, it } from 'vitest';
import { readApiConfig } from '../src/config.ts';
import { consumeRateLimit, createValkeyRateLimitStorage } from '../src/rate-limit.ts';
import { buildServer } from '../src/server.ts';
import { closeValkeyClient, createValkeyClient } from '../src/valkey.ts';

const config = readApiConfig({ ...process.env, LOG_LEVEL: 'silent' });
const database = createDatabaseClient(config.DATABASE_URL, { applicationName: 'api-auth-test' });
const valkey = createValkeyClient(config.REDIS_URL);
const outbox: OutgoingEmail[] = [];
const mailer: Mailer = {
  sendMail: async (email) => {
    outbox.push(email);
    await Promise.resolve();
  },
  close: () => undefined,
};

const auth = createIdentityAuth({
  database: database.db,
  secret: config.AUTH_SECRET,
  appUrl: config.APP_URL,
  mailer,
  rateLimitStorage: createValkeyRateLimitStorage(valkey),
  checkLeakedPasswords: false,
  readInvitedEmail: (token) => readInvitedEmail(database, token),
  recordSecurityEvent: () => Promise.resolve(),
  logger: { warn: () => undefined, error: () => undefined },
});

// Builds the server with identity routes, counting with `count` (Valkey by default).
function buildIdentityServer(
  count = (key: string, rule: { window: number; max: number }) =>
    consumeRateLimit(valkey, key, rule),
) {
  return buildServer({
    config,
    probes: {},
    identity: { auth, appUrl: config.APP_URL, consumeRateLimit: count },
  });
}

const app = buildIdentityServer();
const PASSWORD = 'route test 42';
const newEmail = () => `route-${randomUUID()}@api-identity.test`;
// A fresh client address per test, so per-address limits never leak between tests.
const newAddress = () =>
  `198.51.${String(Math.floor(Math.random() * 250))}.${String(Math.floor(Math.random() * 250))}`;

afterAll(async () => {
  await app.close();
  await database.pool`delete from users where email like '%@api-identity.test'`;
  await closeDatabaseClient(database);
  await closeValkeyClient(valkey);
});

// Posts JSON to an identity route as the admin would.
function post(
  url: string,
  payload: Record<string, unknown>,
  remoteAddress = newAddress(),
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: `/auth${url}`,
    payload,
    remoteAddress,
    headers: { origin: config.APP_URL, 'accept-language': 'en', ...headers },
  });
}

describe('consumeRateLimit', () => {
  it('lets exactly `max` of many simultaneous requests through, then gives a retry time', async () => {
    const key = `test:${randomUUID()}`;
    const decisions = await Promise.all(
      Array.from({ length: 40 }, () => consumeRateLimit(valkey, key, { window: 30, max: 10 })),
    );
    expect(decisions.filter((d) => d.allowed)).toHaveLength(10);
    const refused = decisions.find((d) => !d.allowed);
    expect(refused?.retryAfter).toBeGreaterThan(0);
    expect(refused?.retryAfter).toBeLessThanOrEqual(30);
  });
});

describe('identity routes', () => {
  it('signs up, confirms by code and opens a session through /auth', async () => {
    const email = newEmail();
    const signUp = await post('/sign-up/email', { name: 'Rania', email, password: PASSWORD });
    expect(signUp.statusCode).toBe(200);
    expect(signUp.headers['x-request-id']).toBeDefined();

    await expect.poll(() => outbox.some((m) => m.to === email)).toBe(true);
    const code = /\b(\d{6})\b/.exec(outbox.find((m) => m.to === email)?.text ?? '')?.[1];
    const verify = await post('/email-otp/verify-email', { email, otp: code });
    expect(verify.statusCode).toBe(200);
    const cookies = verify.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    expect(cookies).toContain('zkzok.session_token=');

    const session = await app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie: cookies },
    });
    expect(session.json<{ user: { email: string } }>().user.email).toBe(email);
  });

  it('opens and ends a session for the phone app, which sends its origin in a header', async () => {
    const email = newEmail();
    await post('/sign-up/email', { name: 'Rania', email, password: PASSWORD });
    await expect.poll(() => outbox.some((m) => m.to === email)).toBe(true);
    const code = /\b(\d{6})\b/.exec(outbox.find((m) => m.to === email)?.text ?? '')?.[1];
    await post('/email-otp/verify-email', { email, otp: code });
    const phone = { 'expo-origin': MOBILE_APP_ORIGIN };
    const signIn = await post('/sign-in/email', { email, password: PASSWORD }, newAddress(), phone);
    expect(signIn.statusCode).toBe(200);
    const cookie = signIn.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    // A native app carries no browser origin: a foreign one, or none with the session, is refused.
    for (const headers of [{ 'expo-origin': 'evil://' }, {}]) {
      const forged = await app.inject({
        method: 'POST',
        url: '/auth/sign-out',
        headers: { ...headers, cookie },
        payload: {},
      });
      expect(forged.statusCode).toBe(403);
    }
    const signOut = await app.inject({
      method: 'POST',
      url: '/auth/sign-out',
      headers: { ...phone, cookie },
      payload: {},
    });
    expect(signOut.statusCode).toBe(200);
    const after = await app.inject({
      method: 'GET',
      url: '/auth/get-session',
      headers: { cookie },
    });
    expect(after.json()).toBeNull();
  });

  it('exposes only the listed endpoints', async () => {
    for (const url of [
      '/sign-in/email-otp',
      '/delete-user',
      '/list-sessions',
      '/update-user',
      '/two-factor/send-otp',
      '/two-factor/get-totp-uri',
    ]) {
      const response = await post(url, { email: newEmail() });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: { code: 'not_found' } });
    }
  });

  it('limits per client address and ignores a client-sent address header', async () => {
    const address = newAddress();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await post(
        '/sign-in/email',
        { email: newEmail(), password: PASSWORD },
        address,
        { 'x-zkzok-client-ip': `203.0.113.${String(attempt)}` },
      );
      statuses.push(response.statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it('takes the client address from X-Forwarded-For only from a trusted proxy', async () => {
    const proxied = buildServer({
      config: { ...config, TRUST_PROXY: ['127.0.0.1'] },
      probes: {},
      identity: {
        auth,
        appUrl: config.APP_URL,
        consumeRateLimit: (key, rule) => consumeRateLimit(valkey, key, rule),
      },
    });
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await proxied.inject({
        method: 'POST',
        url: '/auth/sign-in/email',
        payload: { email: newEmail(), password: PASSWORD },
        remoteAddress: '127.0.0.1',
        headers: { origin: config.APP_URL, 'x-forwarded-for': newAddress() },
      });
      statuses.push(response.statusCode);
    }
    expect(statuses.every((status) => status === 401)).toBe(true);
    await proxied.close();
  });

  it('limits per email across client addresses', async () => {
    const email = newEmail();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt++) {
      statuses.push((await post('/request-password-reset', { email })).statusCode);
    }
    expect(statuses.slice(0, 10).every((status) => status === 200)).toBe(true);
    const last = await post('/request-password-reset', { email });
    expect(last.statusCode).toBe(429);
    expect(last.json()).toEqual({ error: { code: 'rate_limited' } });
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('refuses requests while the counter is unreachable (fail closed)', async () => {
    const offline = buildIdentityServer(() => Promise.reject(new Error('connect ECONNREFUSED')));
    const response = await offline.inject({
      method: 'POST',
      url: '/auth/sign-in/email',
      payload: { email: newEmail(), password: PASSWORD },
      headers: { origin: config.APP_URL },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: { code: 'unavailable' } });
    await offline.close();
  });
});
