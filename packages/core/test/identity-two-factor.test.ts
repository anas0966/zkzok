// Authenticator-app two-factor against the real test database (docs/tasks/P1-03).
import { generateTotpCode, generateUnusedTotpCode, readTotpSecretFromUri } from '@zkzok/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { authTwoFactors, users } from '../src/modules/identity/index.ts';
import {
  PASSWORD,
  callAuth,
  client,
  closeIdentityHarness,
  createVerifiedUser,
  newEmail,
  waitForSecurityEvent,
  readCookies,
} from './identity-harness.ts';

afterAll(closeIdentityHarness);

interface TwoFactorSetup {
  readonly email: string;
  readonly cookie: string;
  readonly secret: string;
  readonly backupCodes: readonly string[];
  /** The code that confirmed the setup (refused again for 90 seconds). */
  readonly setupCode: string;
}

// Starts the setup: the password unlocks a fresh secret and backup codes.
async function startTwoFactorSetup(
  cookie: string,
): Promise<{ secret: string; backupCodes: string[] }> {
  const response = await callAuth('/two-factor/enable', { password: PASSWORD }, { cookie });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { totpURI: string; backupCodes: string[] };
  return { secret: readTotpSecretFromUri(body.totpURI), backupCodes: body.backupCodes };
}

// A confirmed user with two-factor on.
async function createTwoFactorUser(): Promise<TwoFactorSetup> {
  const email = newEmail();
  const cookie = await createVerifiedUser(email);
  const { secret, backupCodes } = await startTwoFactorSetup(cookie);
  const setupCode = generateTotpCode(secret);
  const confirm = await callAuth('/two-factor/verify-totp', { code: setupCode }, { cookie });
  expect(confirm.status).toBe(200);
  // Confirming rotates the session; the browser keeps the new cookie.
  return { email, cookie: readCookies(confirm) || cookie, secret, backupCodes, setupCode };
}

// A code still inside the accepted window that the setup did not use.
const generateUnusedCode = ({ secret, setupCode }: TwoFactorSetup) =>
  generateUnusedTotpCode(secret, setupCode);

// First step of sign-in; returns the answer and the cookie that carries the pending challenge.
async function signInWithPassword(
  email: string,
  extraCookie = '',
): Promise<{ body: unknown; cookie: string }> {
  const response = await callAuth(
    '/sign-in/email',
    { email, password: PASSWORD },
    extraCookie ? { cookie: extraCookie } : {},
  );
  expect(response.status).toBe(200);
  return { body: await response.json(), cookie: readCookies(response) };
}

// Whether a cookie header opens a session.
async function readSessionEmail(cookie: string): Promise<string | null> {
  const response = await callAuth('/get-session', undefined, { cookie, method: 'GET' });
  const session = (await response.json()) as { user?: { email: string } } | null;
  return session?.user?.email ?? null;
}

describe('two-factor setup (screen 53)', () => {
  it('needs the password, and turns on only after a correct code', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const wrongPassword = await callAuth(
      '/two-factor/enable',
      { password: 'wrong pass 1' },
      { cookie },
    );
    expect(wrongPassword.status).toBe(400);

    const { secret, backupCodes } = await startTwoFactorSetup(cookie);
    expect(backupCodes).toHaveLength(10);
    const [pending] = await client.db.select().from(users).where(eq(users.email, email));
    expect(pending?.twoFactorEnabled).toBe(false);

    const wrong = await callAuth('/two-factor/verify-totp', { code: '000000' }, { cookie });
    expect(wrong.status).toBe(401);
    const right = await callAuth(
      '/two-factor/verify-totp',
      { code: generateTotpCode(secret) },
      { cookie },
    );
    expect(right.status).toBe(200);
    const [enabled] = await client.db.select().from(users).where(eq(users.email, email));
    expect(enabled?.twoFactorEnabled).toBe(true);
    expect(await waitForSecurityEvent(enabled?.id ?? '', 'twoFactorEnabled')).toMatchObject({
      ip: '203.0.113.7',
    });
  });

  it('stores neither the secret nor the backup codes as given', async () => {
    const { email, secret, backupCodes } = await createTwoFactorUser();
    const [user] = await client.db.select().from(users).where(eq(users.email, email));
    const [row] = await client.db
      .select()
      .from(authTwoFactors)
      .where(eq(authTwoFactors.userId, user?.id ?? ''));
    expect(row?.secret).not.toContain(secret);
    for (const code of backupCodes) expect(row?.backupCodes).not.toContain(code);
  });
});

describe('two-factor sign-in (screen 54)', () => {
  it('opens no session after the password alone', async () => {
    const { email } = await createTwoFactorUser();
    const { body, cookie } = await signInWithPassword(email);
    expect(body).toMatchObject({ twoFactorRedirect: true });
    expect(await readSessionEmail(cookie)).toBeNull();
  });

  it('opens the session with the app code', async () => {
    const setup = await createTwoFactorUser();
    const { cookie } = await signInWithPassword(setup.email);
    const verify = await callAuth(
      '/two-factor/verify-totp',
      { code: generateUnusedCode(setup) },
      { cookie },
    );
    expect(verify.status).toBe(200);
    expect(await readSessionEmail(readCookies(verify))).toBe(setup.email);
  });

  it('refuses a code that already opened a session, like a wrong one', async () => {
    const setup = await createTwoFactorUser();
    const code = generateUnusedCode(setup);
    const first = await signInWithPassword(setup.email);
    const used = await callAuth('/two-factor/verify-totp', { code }, { cookie: first.cookie });
    expect(used.status).toBe(200);

    const second = await signInWithPassword(setup.email);
    const replayed = await callAuth('/two-factor/verify-totp', { code }, { cookie: second.cookie });
    const wrong = await callAuth(
      '/two-factor/verify-totp',
      { code: '000000' },
      { cookie: second.cookie },
    );
    expect(replayed.status).toBe(wrong.status);
    expect(((await replayed.json()) as { code: string }).code).toBe('INVALID_CODE');
    expect(await readSessionEmail(readCookies(replayed))).toBeNull();
  });

  it('refuses the setup code for the first sign-in, and accepts a new one', async () => {
    const setup = await createTwoFactorUser();
    const { cookie } = await signInWithPassword(setup.email);
    const replayed = await callAuth(
      '/two-factor/verify-totp',
      { code: setup.setupCode },
      { cookie },
    );
    expect(replayed.status).toBe(401);
    const fresh = await callAuth(
      '/two-factor/verify-totp',
      { code: generateUnusedCode(setup) },
      { cookie },
    );
    expect(fresh.status).toBe(200);
  });

  it('accepts each backup code once', async () => {
    const { email, backupCodes } = await createTwoFactorUser();
    const [first] = backupCodes;
    const signIn = await signInWithPassword(email);
    const used = await callAuth(
      '/two-factor/verify-backup-code',
      { code: first },
      { cookie: signIn.cookie },
    );
    expect(used.status).toBe(200);
    expect(await readSessionEmail(readCookies(used))).toBe(email);

    const again = await signInWithPassword(email);
    const reused = await callAuth(
      '/two-factor/verify-backup-code',
      { code: first },
      { cookie: again.cookie },
    );
    expect(reused.status).toBe(401);
  });

  it('skips the second step on a trusted device', async () => {
    const setup = await createTwoFactorUser();
    const { email } = setup;
    const { cookie } = await signInWithPassword(email);
    const verify = await callAuth(
      '/two-factor/verify-totp',
      { code: generateUnusedCode(setup), trustDevice: true },
      { cookie },
    );
    expect(verify.status).toBe(200);
    const trusted = verify.headers.getSetCookie().find((line) => line.includes('trust_device'));
    expect(trusted).toMatch(/HttpOnly/i);

    const next = await signInWithPassword(email, readCookies(verify));
    expect(next.body).not.toMatchObject({ twoFactorRedirect: true });
  });

  it('locks the account after 10 wrong codes, even with the right one next', async () => {
    const setup = await createTwoFactorUser();
    const { email } = setup;
    for (let attempt = 0; attempt < 10; attempt++) {
      const { cookie } = await signInWithPassword(email);
      await callAuth('/two-factor/verify-totp', { code: '000000' }, { cookie });
    }
    const { cookie } = await signInWithPassword(email);
    const locked = await callAuth(
      '/two-factor/verify-totp',
      { code: generateUnusedCode(setup) },
      { cookie },
    );
    expect(locked.status).not.toBe(200);
    expect(await readSessionEmail(readCookies(locked))).toBeNull();
  });
});

describe('two-factor management (screen 84)', () => {
  it('needs the password to issue new backup codes, which replace the old ones', async () => {
    const { email, cookie, backupCodes } = await createTwoFactorUser();
    const refused = await callAuth(
      '/two-factor/generate-backup-codes',
      { password: 'wrong pass 1' },
      { cookie },
    );
    expect(refused.status).toBe(400);
    const issued = await callAuth(
      '/two-factor/generate-backup-codes',
      { password: PASSWORD },
      { cookie },
    );
    const fresh = ((await issued.json()) as { backupCodes: string[] }).backupCodes;
    expect(fresh).toHaveLength(10);
    const signIn = await signInWithPassword(email);
    const old = await callAuth(
      '/two-factor/verify-backup-code',
      { code: backupCodes[0] },
      { cookie: signIn.cookie },
    );
    expect(old.status).toBe(401);
  });

  it('needs the password to turn off, after which sign-in is one step again', async () => {
    const { email, cookie } = await createTwoFactorUser();
    const refused = await callAuth('/two-factor/disable', { password: 'wrong pass 1' }, { cookie });
    expect(refused.status).toBe(400);
    const off = await callAuth('/two-factor/disable', { password: PASSWORD }, { cookie });
    expect(off.status).toBe(200);
    const [user] = await client.db.select().from(users).where(eq(users.email, email));
    await waitForSecurityEvent(user?.id ?? '', 'twoFactorDisabled');
    const { body, cookie: session } = await signInWithPassword(email);
    expect(body).not.toMatchObject({ twoFactorRedirect: true });
    expect(await readSessionEmail(session)).toBe(email);
  });

  it('keeps code-by-email and showing the secret again turned off', async () => {
    const { cookie } = await createTwoFactorUser();
    for (const path of [
      '/two-factor/send-otp',
      '/two-factor/verify-otp',
      '/two-factor/get-totp-uri',
    ]) {
      const response = await callAuth(path, { password: PASSWORD, code: '123456' }, { cookie });
      expect(response.status).toBe(404);
    }
  });
});
