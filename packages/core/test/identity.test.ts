// Identity flows against the real test database, through Better Auth's HTTP handler
// (docs/tasks/P1-02-identity.md).
import { randomUUID } from 'node:crypto';
import { closeDatabaseClient, createDatabaseClient, readDatabaseConfig } from '@zkzok/db';
import { eq, like } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  authVerifications,
  createIdentityAuth,
  users,
  type IdentityRateLimitStorage,
} from '../src/modules/identity/index.ts';
import type { Mailer, OutgoingEmail } from '../src/modules/mail/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'identity-test' });

const APP_URL = 'http://admin.test';
const PASSWORD = 'correct horse 1';

// Every email "sent", newest last.
const outbox: OutgoingEmail[] = [];
const mailer: Mailer = {
  sendMail: async (email) => {
    outbox.push(email);
    await Promise.resolve();
  },
  close: () => undefined,
};

// Rate limits are covered in the API tests against Valkey; here every request passes.
const rateLimitCalls: string[] = [];
const rateLimitStorage: IdentityRateLimitStorage = {
  consume: async (key) => {
    rateLimitCalls.push(key);
    return Promise.resolve({ allowed: true, retryAfter: null });
  },
};

const logged: string[] = [];
const auth = createIdentityAuth({
  database: client.db,
  secret: 'test-only-secret-with-at-least-32-characters',
  appUrl: APP_URL,
  mailer,
  rateLimitStorage,
  checkLeakedPasswords: false,
  logger: {
    warn: (message) => logged.push(message),
    error: (message) => logged.push(message),
  },
});

afterAll(async () => {
  await client.db.delete(users).where(like(users.email, '%@identity.test'));
  await closeDatabaseClient(client);
});

interface CallOptions {
  readonly cookie?: string;
  readonly locale?: string;
  readonly method?: 'GET' | 'POST';
}

// Calls an auth route the way the browser does (same origin as the admin).
async function callAuth(
  path: string,
  body?: Record<string, unknown>,
  { cookie, locale = 'ar', method = 'POST' }: CallOptions = {},
): Promise<Response> {
  const headers = new Headers({
    origin: APP_URL,
    'accept-language': locale,
    'x-zkzok-client-ip': '203.0.113.7',
  });
  if (body) headers.set('content-type', 'application/json');
  if (cookie) headers.set('cookie', cookie);
  return auth.handler(
    new Request(`${APP_URL}/auth${path}`, {
      method,
      headers,
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

// Reads the `name=value` pairs a response sets, joined like a browser's `Cookie` header.
function readCookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
}

// Waits for the latest email to an address (sending does not delay the response).
async function waitForEmail(to: string, count = 1): Promise<OutgoingEmail> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const sent = outbox.filter((email) => email.to === to);
    const newest = sent.at(-1);
    if (sent.length >= count && newest) return newest;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no email #${String(count)} to ${to}`);
}

// Reads the 6-digit code out of a verification email.
function readCode(email: OutgoingEmail): string {
  const code = /\b(\d{6})\b/.exec(email.text)?.[1];
  if (!code) throw new Error('no code in email');
  return code;
}

const newEmail = () => `user-${randomUUID()}@identity.test`;

// Signs up and confirms the email; returns the session cookie.
async function createVerifiedUser(email: string, password = PASSWORD): Promise<string> {
  await callAuth('/sign-up/email', { name: 'Rania Odeh', email, password });
  const otp = readCode(await waitForEmail(email));
  const verified = await callAuth('/email-otp/verify-email', { email, otp });
  expect(verified.status).toBe(200);
  return readCookies(verified);
}

describe('sign-up and email code (screens 01, 02)', () => {
  it('creates the user without a session and emails a 6-digit code in the request language', async () => {
    const email = newEmail();
    const response = await callAuth(
      '/sign-up/email',
      { name: 'Rania Odeh', email, password: PASSWORD },
      { locale: 'en' },
    );
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().some((c) => c.includes('session_token'))).toBe(false);

    const message = await waitForEmail(email);
    expect(message.subject).toContain('verification code');
    expect(readCode(message)).toMatch(/^\d{6}$/);
    expect(message.text).toContain('10 minutes');
    expect(message.html).toContain('dir="ltr"');

    const [row] = await client.db.select().from(users).where(eq(users.email, email));
    expect(row?.emailVerified).toBe(false);
    expect(row?.locale).toBe('en');
    expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it('stores the code hashed, never as sent', async () => {
    const email = newEmail();
    await callAuth('/sign-up/email', { name: 'R', email, password: PASSWORD });
    const code = readCode(await waitForEmail(email));
    const rows = await client.db
      .select()
      .from(authVerifications)
      .where(like(authVerifications.identifier, `%${email}%`));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.value).not.toContain(code);
  });

  it('opens a session once the code is confirmed', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const session = await callAuth('/get-session', undefined, { cookie, method: 'GET' });
    const body = (await session.json()) as { user: { email: string; emailVerified: boolean } };
    expect(body.user.email).toBe(email);
    expect(body.user.emailVerified).toBe(true);
  });

  it('voids the code after 3 wrong guesses', async () => {
    const email = newEmail();
    await callAuth('/sign-up/email', { name: 'R', email, password: PASSWORD });
    const otp = readCode(await waitForEmail(email));
    const wrong = otp === '000000' ? '111111' : '000000';
    for (let guess = 0; guess < 3; guess++) {
      const response = await callAuth('/email-otp/verify-email', { email, otp: wrong });
      expect(response.status).toBe(400);
    }
    const late = await callAuth('/email-otp/verify-email', { email, otp });
    expect(late.status).not.toBe(200);
  });

  it('answers a duplicate sign-up like a new one and warns the owner instead', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const fresh = await callAuth('/sign-up/email', {
      name: 'X',
      email: newEmail(),
      password: PASSWORD,
    });
    const duplicate = await callAuth('/sign-up/email', { name: 'X', email, password: PASSWORD });
    expect(duplicate.status).toBe(fresh.status);
    expect(Object.keys((await duplicate.json()) as object).sort()).toEqual(
      Object.keys((await fresh.json()) as object).sort(),
    );
    const notice = await waitForEmail(email, 2);
    expect(notice.subject).toBe('محاولة تسجيل ببريدك الإلكتروني');
    expect(notice.text).toContain(`${APP_URL}/sign-in`);
  });

  it('refuses a password without a digit or shorter than 8 characters', async () => {
    for (const password of ['no digits here', 'a1b2']) {
      const response = await callAuth('/sign-up/email', { name: 'R', email: newEmail(), password });
      expect(response.status).toBe(400);
    }
    const noDigit = await callAuth('/sign-up/email', {
      name: 'R',
      email: newEmail(),
      password: 'no digits here',
    });
    expect(((await noDigit.json()) as { code: string }).code).toBe('PASSWORD_POLICY_VIOLATION');
  });
});

describe('sign-in and sign-out (screen 50)', () => {
  it('refuses an unconfirmed account and sends it a new code', async () => {
    const email = newEmail();
    await callAuth('/sign-up/email', { name: 'R', email, password: PASSWORD });
    await waitForEmail(email);
    const response = await callAuth('/sign-in/email', { email, password: PASSWORD });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code: string }).code).toBe('EMAIL_NOT_VERIFIED');
    await waitForEmail(email, 2);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const wrongPassword = await callAuth('/sign-in/email', { email, password: 'wrong pass 9' });
    const unknown = await callAuth('/sign-in/email', { email: newEmail(), password: PASSWORD });
    expect(wrongPassword.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(await wrongPassword.json()).toEqual(await unknown.json());
  });

  it('signs in with an httpOnly SameSite=Lax cookie and signs out', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const signIn = await callAuth('/sign-in/email', { email, password: PASSWORD });
    expect(signIn.status).toBe(200);
    const sessionCookie = signIn.headers
      .getSetCookie()
      .find((line) => line.startsWith('zkzok.session_token='));
    expect(sessionCookie).toMatch(/HttpOnly/i);
    expect(sessionCookie).toMatch(/SameSite=Lax/i);

    const cookie = readCookies(signIn);
    const signOut = await callAuth('/sign-out', {}, { cookie });
    expect(signOut.status).toBe(200);
    const after = await callAuth('/get-session', undefined, { cookie, method: 'GET' });
    expect(await after.json()).toBeNull();
  });

  it('refuses a cookie-carrying request from another origin (CSRF)', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const forged = await auth.handler(
      new Request(`${APP_URL}/auth/sign-out`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json', cookie },
        body: '{}',
      }),
    );
    expect(forged.status).toBe(403);
    const session = await callAuth('/get-session', undefined, { cookie, method: 'GET' });
    expect(await session.json()).not.toBeNull();
  });
});

describe('password reset (screens 51, 52)', () => {
  it('answers the same for an unknown address and emails a 30-minute link to a known one', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const known = await callAuth('/request-password-reset', { email });
    const unknown = await callAuth('/request-password-reset', { email: newEmail() });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());

    const message = await waitForEmail(email, 2);
    expect(message.text).toMatch(new RegExp(`${APP_URL}/reset-password\\?token=\\S+`));
    expect(message.text).toContain('30');
  });

  it('enforces the policy, then sets the password and ends every other session', async () => {
    const email = newEmail();
    const oldCookie = await createVerifiedUser(email);
    await callAuth('/request-password-reset', { email });
    const link = /reset-password\?token=(\S+)/.exec((await waitForEmail(email, 2)).text);
    const token = decodeURIComponent(link?.[1] ?? '');

    const weak = await callAuth('/reset-password', { token, newPassword: 'short' });
    expect(weak.status).toBe(400);

    const reset = await callAuth('/reset-password', { token, newPassword: 'new password 2' });
    expect(reset.status).toBe(200);
    const old = await callAuth('/get-session', undefined, { cookie: oldCookie, method: 'GET' });
    expect(await old.json()).toBeNull();

    const signIn = await callAuth('/sign-in/email', { email, password: 'new password 2' });
    expect(signIn.status).toBe(200);
    const reuse = await callAuth('/reset-password', { token, newPassword: 'another one 3' });
    expect(reuse.status).toBe(400);
  });
});

describe('hardening', () => {
  it('turns off endpoints that would bypass these flows', async () => {
    for (const path of ['/sign-in/email-otp', '/email-otp/reset-password', '/sign-in/social']) {
      const response = await callAuth(path, { email: newEmail(), otp: '123456' });
      expect(response.status).toBe(404);
    }
    const signInCode = await callAuth('/email-otp/send-verification-otp', {
      email: newEmail(),
      type: 'sign-in',
    });
    expect(signInCode.status).toBe(400);
  });

  it('counts requests per client address for rate limiting', async () => {
    rateLimitCalls.length = 0;
    await callAuth('/sign-in/email', { email: newEmail(), password: PASSWORD });
    expect(rateLimitCalls.some((key) => key.includes('203.0.113.7'))).toBe(true);
  });

  it('keeps telemetry off and email addresses out of the logs', async () => {
    expect(auth.options.telemetry).toEqual({ enabled: false });
    const email = newEmail();
    await createVerifiedUser(email);
    await callAuth('/sign-up/email', { name: 'X', email, password: PASSWORD });
    await waitForEmail(email, 2);
    expect(logged.join('\n')).not.toContain('@identity.test');
  });
});
