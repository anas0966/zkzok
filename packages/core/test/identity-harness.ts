// Shared harness for the identity tests: Better Auth on the real test database, a fake
// mailer and an always-allow rate limiter (docs/tasks/P1-02, P1-03).
import { randomUUID } from 'node:crypto';
import { closeDatabaseClient, createDatabaseClient, readDatabaseConfig } from '@zkzok/db';
import { like } from 'drizzle-orm';
import { expect } from 'vitest';
import {
  createIdentityAuth,
  users,
  type IdentityRateLimitStorage,
} from '../src/modules/identity/index.ts';
import type { Mailer, OutgoingEmail } from '../src/modules/mail/index.ts';
import { recordUserSecurityEvent } from '../src/modules/audit/index.ts';
import type { IdentitySecurityEvent, SignedInUser } from '../src/modules/identity/index.ts';
import { readInvitedEmail } from '../src/modules/team/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
export const client = createDatabaseClient(config.DATABASE_URL, {
  applicationName: 'identity-test',
});

export const APP_URL = 'http://admin.test';
export const PASSWORD = 'correct horse 1';

// Every email "sent", newest last.
export const outbox: OutgoingEmail[] = [];
const mailer: Mailer = {
  sendMail: async (email) => {
    outbox.push(email);
    await Promise.resolve();
  },
  close: () => undefined,
};

// Rate limits are covered in the API tests against Valkey; here every request passes.
export const rateLimitCalls: string[] = [];
const rateLimitStorage: IdentityRateLimitStorage = {
  consume: async (key) => {
    rateLimitCalls.push(key);
    return Promise.resolve({ allowed: true, retryAfter: null });
  },
};

export const logged: string[] = [];
// Security events identity reported, in order.
export const securityEvents: IdentitySecurityEvent[] = [];
export const auth = createIdentityAuth({
  database: client.db,
  secret: 'test-only-secret-with-at-least-32-characters',
  appUrl: APP_URL,
  mailer,
  rateLimitStorage,
  checkLeakedPasswords: false,
  readInvitedEmail: (token) => readInvitedEmail(client, token),
  recordSecurityEvent: async (event) => {
    securityEvents.push(event);
    await recordUserSecurityEvent(client, {
      userId: event.userId,
      action: `security.${event.kind}`,
      ip: event.ip,
    });
  },
  logger: {
    warn: (message) => logged.push(message),
    error: (message) => logged.push(message),
  },
});

// Removes the users these tests created and closes the pool; call from `afterAll`.
export async function closeIdentityHarness(): Promise<void> {
  await client.db.delete(users).where(like(users.email, '%@identity.test'));
  await closeDatabaseClient(client);
}

interface CallOptions {
  readonly cookie?: string;
  readonly locale?: string;
  readonly method?: 'GET' | 'POST';
}

// Calls an auth route the way the browser does (same origin as the admin).
export async function callAuth(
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
export function readCookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ');
}

// Waits for the latest email to an address (sending does not delay the response).
export async function waitForSentEmail(to: string, count = 1): Promise<OutgoingEmail> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const sent = outbox.filter((email) => email.to === to);
    const newest = sent.at(-1);
    if (sent.length >= count && newest) return newest;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no email #${String(count)} to ${to}`);
}

// Waits for identity to report a security event about a person (reports are not awaited).
export async function waitForSecurityEvent(
  userId: string,
  kind: IdentitySecurityEvent['kind'],
): Promise<IdentitySecurityEvent> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const found = securityEvents.find((event) => event.userId === userId && event.kind === kind);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`no ${kind} event for ${userId}`);
}

// Reads the 6-digit code out of a verification email.
export function readCode(email: OutgoingEmail): string {
  const code = /\b(\d{6})\b/.exec(email.text)?.[1];
  if (!code) throw new Error('no code in email');
  return code;
}

export const newEmail = (): string => `user-${randomUUID()}@identity.test`;

// Signs up and confirms the email; returns the session cookie.
export async function createVerifiedUser(email: string, password = PASSWORD): Promise<string> {
  await callAuth('/sign-up/email', { name: 'Rania Odeh', email, password });
  const otp = readCode(await waitForSentEmail(email));
  const verified = await callAuth('/email-otp/verify-email', { email, otp });
  expect(verified.status).toBe(200);
  return readCookies(verified);
}

/**
 * Adds a person to the identity tables, without signing in (for services that take a user).
 *
 * @param options - Their name, and whether two-factor is on.
 * @param options.name - Their name.
 * @param options.twoFactorEnabled - Whether two-factor is on.
 * @returns The person as the services see them.
 */
export async function createPerson({
  name = 'Test Person',
  twoFactorEnabled = false,
}: { readonly name?: string; readonly twoFactorEnabled?: boolean } = {}): Promise<SignedInUser> {
  const email = newEmail();
  const [row] = await client.db
    .insert(users)
    .values({ name, email, emailVerified: true, twoFactorEnabled })
    .returning();
  if (!row) throw new Error('user not created');
  return { userId: row.id, name: row.name, email, locale: 'en' };
}
