// Identity flows against the real test database, through Better Auth's HTTP handler
// (docs/tasks/P1-02-identity.md).
import { eq, like } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { authVerifications, users } from '../src/modules/identity/index.ts';
import {
  APP_URL,
  PASSWORD,
  auth,
  callAuth,
  client,
  closeIdentityHarness,
  createVerifiedUser,
  logged,
  newEmail,
  rateLimitCalls,
  readCode,
  readCookies,
  waitForSentEmail,
} from './identity-harness.ts';

afterAll(closeIdentityHarness);

// Moves matching codes and links one second into the past, as if their time had run out.
async function expireVerifications(identifierPattern: string): Promise<void> {
  await client.db
    .update(authVerifications)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(like(authVerifications.identifier, identifierPattern));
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

    const message = await waitForSentEmail(email);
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
    const code = readCode(await waitForSentEmail(email));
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

  it('refuses a correct code once its 10 minutes have passed (P1-11)', async () => {
    const email = newEmail();
    await callAuth('/sign-up/email', { name: 'R', email, password: PASSWORD });
    const otp = readCode(await waitForSentEmail(email));
    await expireVerifications(`%${email}%`);
    const late = await callAuth('/email-otp/verify-email', { email, otp });
    expect(late.status).toBe(400);
    const [row] = await client.db.select().from(users).where(eq(users.email, email));
    expect(row?.emailVerified).toBe(false);
  });

  it('voids the code after 3 wrong guesses', async () => {
    const email = newEmail();
    await callAuth('/sign-up/email', { name: 'R', email, password: PASSWORD });
    const otp = readCode(await waitForSentEmail(email));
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
    const notice = await waitForSentEmail(email, 2);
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
    await waitForSentEmail(email);
    const response = await callAuth('/sign-in/email', { email, password: PASSWORD });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code: string }).code).toBe('EMAIL_NOT_VERIFIED');
    await waitForSentEmail(email, 2);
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

    const message = await waitForSentEmail(email, 2);
    expect(message.text).toMatch(new RegExp(`${APP_URL}/reset-password\\?token=\\S+`));
    expect(message.text).toContain('30');
  });

  it('refuses a reset link once its 30 minutes have passed (P1-11)', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    await callAuth('/request-password-reset', { email });
    const link = /reset-password\?token=(\S+)/.exec((await waitForSentEmail(email, 2)).text);
    const token = decodeURIComponent(link?.[1] ?? '');
    await expireVerifications(`reset-password:${token}`);
    const late = await callAuth('/reset-password', { token, newPassword: 'new password 2' });
    expect(late.status).toBe(400);
    const signIn = await callAuth('/sign-in/email', { email, password: PASSWORD });
    expect(signIn.status).toBe(200);
  });

  it('enforces the policy, then sets the password and ends every other session', async () => {
    const email = newEmail();
    const oldCookie = await createVerifiedUser(email);
    await callAuth('/request-password-reset', { email });
    const link = /reset-password\?token=(\S+)/.exec((await waitForSentEmail(email, 2)).text);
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

describe('reset links and timing (P1-10)', () => {
  // The token in the newest reset email to an address, after `count` emails in total.
  async function readResetToken(email: string, count: number): Promise<string> {
    const link = /reset-password\?token=(\S+)/.exec((await waitForSentEmail(email, count)).text);
    return decodeURIComponent(link?.[1] ?? '');
  }

  it('voids every older link once one of them sets the password', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    await callAuth('/request-password-reset', { email });
    const older = await readResetToken(email, 2);
    await callAuth('/request-password-reset', { email });
    const newer = await readResetToken(email, 3);
    expect(newer).not.toBe(older);

    const reset = await callAuth('/reset-password', {
      token: newer,
      newPassword: 'new password 2',
    });
    expect(reset.status).toBe(200);
    const stale = await callAuth('/reset-password', {
      token: older,
      newPassword: 'attacker pass 4',
    });
    expect(stale.status).toBe(400);
    const signIn = await callAuth('/sign-in/email', { email, password: 'new password 2' });
    expect(signIn.status).toBe(200);
  });

  // The median time of `runs` calls, in milliseconds.
  async function measureMedianMs(runs: number, call: () => Promise<unknown>): Promise<number> {
    const times: number[] = [];
    for (let run = 0; run < runs; run++) {
      const started = performance.now();
      await call();
      times.push(performance.now() - started);
    }
    times.sort((x, y) => x - y);
    return times[Math.floor(runs / 2)] ?? 0;
  }

  // Whether two timings are close enough that an attacker cannot tell them apart over a network.
  const isIndistinguishable = (first: number, second: number) =>
    Math.abs(first - second) <= Math.max(first, second) * 0.5 + 25;

  it('takes as long for an unknown address as for a wrong password', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const known = await measureMedianMs(7, () =>
      callAuth('/sign-in/email', { email, password: 'wrong pass 9' }),
    );
    const unknown = await measureMedianMs(7, () =>
      callAuth('/sign-in/email', { email: newEmail(), password: 'wrong pass 9' }),
    );
    expect(isIndistinguishable(known, unknown)).toBe(true);
  });

  it('takes as long to request a reset for an unknown address as for a known one', async () => {
    const email = newEmail();
    await createVerifiedUser(email);
    const known = await measureMedianMs(7, () => callAuth('/request-password-reset', { email }));
    const unknown = await measureMedianMs(7, () =>
      callAuth('/request-password-reset', { email: newEmail() }),
    );
    expect(isIndistinguishable(known, unknown)).toBe(true);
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
    await waitForSentEmail(email, 2);
    expect(logged.join('\n')).not.toContain('@identity.test');
  });
});

describe('reading the session for other modules', () => {
  it('returns the signed-in person from the cookie, and null without one', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const user = await auth.readSession(new Headers({ cookie }));
    expect(user).toMatchObject({ email, name: 'Rania Odeh', locale: 'ar' });
    expect(await auth.readSession(new Headers())).toBeNull();
  });
});
