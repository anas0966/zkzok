/**
 * Signing in and out on the phone (P6-02), with the errors classified as the admin does.
 * @module mobile
 */
import { Platform } from 'react-native';
import { readAuthErrorKind, type AuthErrorKind } from '@zkzok/core/identity/auth-errors';
import { deleteDeviceValue } from '../device/device-storage.ts';
import { AUTH_STORAGE_PREFIX, authClient } from './auth-client.ts';

/** A refused identity request: the server's code and the kind of failure it shows as. */
export class AuthFailure extends Error {
  /** HTTP status, 0 when the server could not be reached. */
  readonly status: number;
  /** The server's code, e.g. `EMAIL_NOT_VERIFIED`. */
  readonly code: string | undefined;
  /** How the screen words it. */
  readonly kind: AuthErrorKind;

  /**
   * Records a refused identity request.
   *
   * @param status - HTTP status, 0 for no answer.
   * @param code - The server's code, if any.
   */
  constructor(status: number, code: string | undefined) {
    super(`identity request failed: ${String(status)} ${code ?? ''}`.trim());
    this.name = 'AuthFailure';
    this.status = status;
    this.code = code;
    this.kind = readAuthErrorKind(status, code);
  }
}

/** What Better Auth's client answers. */
interface ClientAnswer<T> {
  // eslint-disable-next-line id-denylist -- Better Auth's answer field.
  readonly data: T | null;
  readonly error: { readonly status?: number; readonly code?: string | undefined } | null;
}

/**
 * Runs one identity call and unwraps its answer.
 *
 * @param call - The client call.
 * @returns Its data.
 * @throws AuthFailure when refused or unreachable.
 */
async function runAuthCall<T>(call: () => Promise<ClientAnswer<T>>): Promise<T | null> {
  let answer: ClientAnswer<T>;
  try {
    answer = await call();
  } catch {
    throw new AuthFailure(0, undefined);
  }
  if (answer.error) throw new AuthFailure(answer.error.status ?? 0, answer.error.code);
  return answer.data;
}

/** The signed-in person. */
export interface PhoneUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/**
 * Reads who is signed in on this phone.
 *
 * @returns The person, or `null` when signed out.
 * @throws AuthFailure when the server cannot be reached.
 */
export async function readSignedInUser(): Promise<PhoneUser | null> {
  const session = await runAuthCall(() => authClient.getSession());
  return session?.user ?? null;
}

/**
 * Signs in with email and password. The phone keeps the session (SecureStore).
 *
 * @param email - The email.
 * @param password - The password.
 * @returns Whether the second step (an authenticator or backup code) is needed.
 * @throws AuthFailure on wrong credentials (`credentials`), an unconfirmed email
 *   (`EMAIL_NOT_VERIFIED`), too many attempts, or no connection.
 * @see verifySecondFactor - the second step.
 */
export async function signInWithPassword(
  email: string,
  password: string,
): Promise<{ readonly twoFactorRequired: boolean }> {
  const answer = (await runAuthCall(() =>
    authClient.signIn.email({ email: email.trim(), password, rememberMe: true }),
  )) as { twoFactorRedirect?: unknown } | null;
  return { twoFactorRequired: answer?.twoFactorRedirect === true };
}

/**
 * The second sign-in step: an authenticator code or a backup code.
 *
 * @param code - The code.
 * @param method - `app` for the authenticator, `backup` for a backup code.
 * @returns Resolves once the session is open.
 * @throws AuthFailure on a wrong code, a lock, or an expired first step.
 */
export async function verifySecondFactor(code: string, method: 'app' | 'backup'): Promise<void> {
  const trimmed = code.trim();
  await runAuthCall(() =>
    method === 'app'
      ? authClient.twoFactor.verifyTotp({ code: trimmed, trustDevice: true })
      : authClient.twoFactor.verifyBackupCode({ code: trimmed, trustDevice: true }),
  );
}

/**
 * Signs out: ends the session on the server, then forgets it on the phone even when the
 * server could not be reached, so no session stays on a phone its owner left.
 *
 * @returns Resolves once forgotten here.
 */
export async function signOutOfPhone(): Promise<void> {
  try {
    await authClient.signOut();
  } finally {
    await Promise.all(
      ['cookie', 'session_data'].map((name) =>
        deleteDeviceValue(`${AUTH_STORAGE_PREFIX}_${name}`).catch(() => undefined),
      ),
    );
  }
}

/**
 * Gives the session cookie to send with a request outside the identity client (GraphQL).
 *
 * @returns The `cookie` header value; empty on the web build, where the browser sends it.
 */
export async function readSessionCookie(): Promise<string> {
  if (Platform.OS === 'web') return '';
  return authClient.getCookie();
}
