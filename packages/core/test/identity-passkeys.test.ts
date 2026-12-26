// Passkeys against the real test database and Better Auth's WebAuthn verification, with a
// software authenticator (docs/tasks/P1-03).
import { createSoftwareAuthenticator, type SoftwareAuthenticator } from '@zkzok/testing';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { authPasskeys, type PasskeySummary } from '../src/modules/identity/index.ts';
import {
  APP_URL,
  PASSWORD,
  auth,
  callAuth,
  client,
  closeIdentityHarness,
  createVerifiedUser,
  newEmail,
  readCookies,
} from './identity-harness.ts';

afterAll(closeIdentityHarness);

// Adds the cookies a response sets to a `Cookie` header, replacing same-name ones.
function mergeCookies(current: string, response: Response): string {
  const jar = new Map(
    current
      .split('; ')
      .filter(Boolean)
      .map((pair) => [pair.split('=')[0] ?? '', pair] as const),
  );
  for (const pair of readCookies(response).split('; ').filter(Boolean)) {
    jar.set(pair.split('=')[0] ?? '', pair);
  }
  return [...jar.values()].join('; ');
}

// Registers a passkey for the signed-in user; returns the session cookie (with challenge).
async function registerPasskey(
  cookie: string,
  device: SoftwareAuthenticator,
  name = 'Work laptop',
): Promise<Response> {
  const options = await callAuth('/passkey/generate-register-options', undefined, {
    cookie,
    method: 'GET',
  });
  expect(options.status).toBe(200);
  const withChallenge = mergeCookies(cookie, options);
  const credential = device.createCredential((await options.json()) as never);
  return callAuth(
    '/passkey/verify-registration',
    { response: credential, name },
    { cookie: withChallenge },
  );
}

// Signs in with a passkey alone (no email typed); returns the final response.
async function signInWithPasskey(device: SoftwareAuthenticator): Promise<Response> {
  const options = await callAuth('/passkey/generate-authenticate-options', undefined, {
    method: 'GET',
  });
  expect(options.status).toBe(200);
  const assertion = device.getAssertion((await options.json()) as never);
  return callAuth(
    '/passkey/verify-authentication',
    { response: assertion },
    {
      cookie: readCookies(options),
    },
  );
}

// The email of the session a cookie opens, if any.
async function readSessionEmail(cookie: string): Promise<string | null> {
  const response = await callAuth('/get-session', undefined, { cookie, method: 'GET' });
  return ((await response.json()) as { user?: { email: string } } | null)?.user?.email ?? null;
}

// Lists the signed-in user's passkeys.
async function listPasskeys(cookie: string): Promise<PasskeySummary[]> {
  const response = await callAuth('/passkey/list', undefined, {
    cookie,
    method: 'GET',
  });
  expect(response.status).toBe(200);
  return (await response.json()) as PasskeySummary[];
}

describe('adding a passkey (screen 84b)', () => {
  it('registers a user-verified passkey with its name', async () => {
    const cookie = await createVerifiedUser(newEmail());
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    const registered = await registerPasskey(cookie, device);
    expect(registered.status).toBe(200);
    const [passkey] = await listPasskeys(cookie);
    expect(passkey?.name).toBe('Work laptop');
  });

  it('turns off the plugin list that returns key material', async () => {
    const cookie = await createVerifiedUser(newEmail());
    const response = await callAuth('/passkey/list-user-passkeys', undefined, {
      cookie,
      method: 'GET',
    });
    expect(response.status).toBe(404);
  });

  it('needs a session', async () => {
    const options = await callAuth('/passkey/generate-register-options', undefined, {
      method: 'GET',
    });
    expect(options.status).toBe(401);
  });

  it('refuses a credential made for another site', async () => {
    const cookie = await createVerifiedUser(newEmail());
    const phishing = createSoftwareAuthenticator({ origin: 'https://admin-zkzok.example' });
    const registered = await registerPasskey(cookie, phishing);
    expect(registered.status).toBe(400);
    expect(await listPasskeys(cookie)).toEqual([]);
  });
});

describe('signing in with a passkey (screen 50b)', () => {
  it('opens a session without email or password, and records when it was used', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    await registerPasskey(cookie, device);

    const signedIn = await signInWithPasskey(device);
    expect(signedIn.status).toBe(200);
    expect(await readSessionEmail(readCookies(signedIn))).toBe(email);
    const [row] = await client.db
      .select()
      .from(authPasskeys)
      .where(eq(authPasskeys.credentialID, device.credentialIds[0] ?? ''));
    expect(row?.lastUsedAt).toBeInstanceOf(Date);
    const [summary] = await listPasskeys(readCookies(signedIn));
    expect(summary?.lastUsedAt).toBe(row?.lastUsedAt?.toISOString());
    // Only what the screen needs: no public key, counter or user id.
    expect(Object.keys(summary ?? {}).sort()).toEqual([
      'createdAt',
      'id',
      'lastUsedAt',
      'name',
      'provider',
    ]);
  });

  it('marks a passkey session for the platform admin, and no other (ADR-0029)', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const passwordSession = new Headers({ cookie });
    expect(await auth.readSession(passwordSession)).toMatchObject({ email });
    expect(await auth.readPasskeySession(passwordSession)).toBeNull();
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    await registerPasskey(cookie, device);
    const signedIn = await signInWithPasskey(device);
    const passkeySession = new Headers({ cookie: readCookies(signedIn) });
    expect(await auth.readPasskeySession(passkeySession)).toMatchObject({ email });
    // Adding a passkey does not turn the password session into one.
    expect(await auth.readPasskeySession(passwordSession)).toBeNull();
    expect(await auth.readPasskeySession(new Headers())).toBeNull();
  });

  it('counts as both factors: no authenticator code after a passkey', async () => {
    const email = newEmail();
    const cookie = await createVerifiedUser(email);
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    await registerPasskey(cookie, device);
    const enabled = await callAuth('/two-factor/enable', { password: PASSWORD }, { cookie });
    expect(enabled.status).toBe(200);

    const signedIn = await signInWithPasskey(device);
    expect(await signedIn.json()).not.toMatchObject({ twoFactorRedirect: true });
    expect(await readSessionEmail(readCookies(signedIn))).toBe(email);
  });

  it('refuses a passkey the server does not know, and a replayed assertion', async () => {
    const stranger = createSoftwareAuthenticator({ origin: APP_URL });
    stranger.createCredential({ challenge: 'x', rp: { name: 'zkzok' }, user: { id: 'dXNlcg' } });
    const unknown = await signInWithPasskey(stranger);
    expect(unknown.ok).toBe(false);
    expect(readCookies(unknown)).not.toContain('session_token');

    const cookie = await createVerifiedUser(newEmail());
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    await registerPasskey(cookie, device);
    const options = await callAuth('/passkey/generate-authenticate-options', undefined, {
      method: 'GET',
    });
    const assertion = device.getAssertion((await options.json()) as never);
    const challengeCookie = readCookies(options);
    const first = await callAuth(
      '/passkey/verify-authentication',
      { response: assertion },
      { cookie: challengeCookie },
    );
    expect(first.status).toBe(200);
    const replay = await callAuth(
      '/passkey/verify-authentication',
      { response: assertion },
      { cookie: challengeCookie },
    );
    expect(replay.ok).toBe(false);
  });
});

describe('managing passkeys (screen 84b)', () => {
  it('renames and removes a passkey', async () => {
    const cookie = await createVerifiedUser(newEmail());
    const device = createSoftwareAuthenticator({ origin: APP_URL });
    await registerPasskey(cookie, device);
    const [passkey] = await listPasskeys(cookie);
    const renamed = await callAuth(
      '/passkey/update-passkey',
      { id: passkey?.id, name: 'iPhone' },
      { cookie },
    );
    expect(renamed.status).toBe(200);
    expect((await listPasskeys(cookie))[0]?.name).toBe('iPhone');

    const removed = await callAuth('/passkey/delete-passkey', { id: passkey?.id }, { cookie });
    expect(removed.status).toBe(200);
    expect(await listPasskeys(cookie)).toEqual([]);
    expect((await signInWithPasskey(device)).ok).toBe(false);
  });

  it("cannot touch someone else's passkey", async () => {
    const owner = await createVerifiedUser(newEmail());
    await registerPasskey(owner, createSoftwareAuthenticator({ origin: APP_URL }));
    const [passkey] = await listPasskeys(owner);
    const intruder = await createVerifiedUser(newEmail());
    const renamed = await callAuth(
      '/passkey/update-passkey',
      { id: passkey?.id, name: 'mine' },
      { cookie: intruder },
    );
    const removed = await callAuth(
      '/passkey/delete-passkey',
      { id: passkey?.id },
      { cookie: intruder },
    );
    expect(renamed.ok).toBe(false);
    expect(removed.ok).toBe(false);
    expect(await listPasskeys(owner)).toHaveLength(1);
  });
});
