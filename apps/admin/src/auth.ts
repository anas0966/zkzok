/**
 * Calls to the identity routes (`/api/auth/*`, ADR-0012). Every request carries the
 * language the admin shows, so emails arrive in it.
 * @module admin
 */

/** Where the identity routes answer, through the same-origin `/api` proxy. */
const AUTH_BASE = '/api/auth';

/** The signed-in person, as the session reports it. */
export interface SessionUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/** A refused identity request: HTTP status and the server's code, when it gave one. */
export class AuthRequestError extends Error {
  /** HTTP status, or 0 when the server could not be reached. */
  readonly status: number;
  /** Better Auth's error code (e.g. `EMAIL_NOT_VERIFIED`) or ours (`rate_limited`). */
  readonly code: string | undefined;

  /**
   * Records why an identity request failed.
   *
   * @param status - HTTP status, 0 for a network failure.
   * @param code - The server's error code, if any.
   */
  constructor(status: number, code: string | undefined) {
    super(`identity request failed: ${String(status)} ${code ?? ''}`.trim());
    this.name = 'AuthRequestError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Sends one request to an identity route and reads its JSON answer.
 *
 * @param path - Route under `/api/auth`, e.g. `/sign-in/email`.
 * @param body - JSON body; omitted for a GET.
 * @returns The parsed answer (`null` when empty).
 * @throws AuthRequestError on a refused request or when the server cannot be reached.
 */
async function requestAuth(path: string, body?: Record<string, unknown>): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        'accept-language': document.documentElement.lang || 'ar',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new AuthRequestError(0, 'network');
  }
  const text = await response.text();
  const parsed: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const record = (parsed ?? {}) as { code?: unknown; error?: { code?: unknown } };
    const code = record.code ?? record.error?.code;
    throw new AuthRequestError(response.status, typeof code === 'string' ? code : undefined);
  }
  return parsed;
}

/**
 * Reads the current session.
 *
 * @returns The signed-in user, or `null` when signed out.
 * @throws AuthRequestError when the server cannot be reached.
 */
export async function fetchSession(): Promise<SessionUser | null> {
  const session = (await requestAuth('/get-session')) as { user?: SessionUser } | null;
  return session?.user ?? null;
}

/**
 * Creates an account; a 6-digit code is emailed (screen 01 → 02).
 *
 * @param input - Name, email and password.
 * @returns Resolves once the server accepted it (also for an email already in use).
 * @throws AuthRequestError e.g. `PASSWORD_POLICY_VIOLATION`, `PASSWORD_COMPROMISED`.
 */
export async function signUpWithEmail(input: {
  name: string;
  email: string;
  password: string;
}): Promise<void> {
  await requestAuth('/sign-up/email', input);
}

/**
 * Signs in (screen 50).
 *
 * @param input - Email, password, and whether to stay signed in for 30 days.
 * @returns Resolves once the session cookie is set.
 * @throws AuthRequestError 401 for wrong credentials, 403 `EMAIL_NOT_VERIFIED`.
 */
export async function signInWithEmail(input: {
  email: string;
  password: string;
  rememberMe: boolean;
}): Promise<void> {
  await requestAuth('/sign-in/email', input);
}

/**
 * Signs out and ends the session on the server.
 *
 * @returns Resolves once the cookie is cleared.
 * @throws AuthRequestError when the server cannot be reached.
 */
export async function signOut(): Promise<void> {
  await requestAuth('/sign-out', {});
}

/**
 * Emails a new 6-digit code (screen 02 "Resend"); the previous code stops working.
 *
 * @param email - The address to confirm.
 * @returns Resolves once requested.
 * @throws AuthRequestError e.g. 429 when asked too often.
 */
export async function sendVerificationCode(email: string): Promise<void> {
  await requestAuth('/email-otp/send-verification-otp', { email, type: 'email-verification' });
}

/**
 * Confirms the email with its code and opens a session (screen 02).
 *
 * @param email - The address being confirmed.
 * @param otp - The 6 digits from the email.
 * @returns Resolves once confirmed and signed in.
 * @throws AuthRequestError 400 `INVALID_OTP`, `OTP_EXPIRED` or `TOO_MANY_ATTEMPTS`.
 */
export async function verifyEmailCode(email: string, otp: string): Promise<void> {
  await requestAuth('/email-otp/verify-email', { email, otp });
}

/**
 * Asks for a reset link (screen 51). Answers the same whether or not the address exists.
 *
 * @param email - The address.
 * @returns Resolves once requested.
 * @throws AuthRequestError e.g. 429 when asked too often.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  await requestAuth('/request-password-reset', { email });
}

/**
 * Sets a new password from a reset link (screen 52); every session ends.
 *
 * @param token - The token from the link.
 * @param newPassword - The new password.
 * @returns Resolves once changed.
 * @throws AuthRequestError 400 `INVALID_TOKEN` or a password-policy code.
 */
export async function resetPassword(token: string, newPassword: string): Promise<void> {
  await requestAuth('/reset-password', { token, newPassword });
}

/** Message keys for identity errors, shown above the form. */
export type AuthErrorMessageKey =
  | 'admin.auth.error.credentials'
  | 'admin.auth.error.rateLimited'
  | 'admin.auth.error.network'
  | 'admin.auth.error.invalidCode'
  | 'admin.auth.error.invalidToken'
  | 'admin.auth.error.weakPassword'
  | 'admin.auth.error.compromisedPassword'
  | 'admin.auth.error.unknown';

/**
 * Maps a failed identity request to the message the form shows.
 *
 * @param error - What the request threw.
 * @returns The message key.
 */
export function readAuthErrorMessageKey(error: unknown): AuthErrorMessageKey {
  if (!(error instanceof AuthRequestError)) return 'admin.auth.error.unknown';
  if (error.status === 0 || error.status >= 500) return 'admin.auth.error.network';
  if (error.status === 429) return 'admin.auth.error.rateLimited';
  if (error.status === 401) return 'admin.auth.error.credentials';
  switch (error.code) {
    case 'INVALID_OTP':
    case 'OTP_EXPIRED':
    case 'TOO_MANY_ATTEMPTS':
      return 'admin.auth.error.invalidCode';
    case 'INVALID_TOKEN':
      return 'admin.auth.error.invalidToken';
    case 'PASSWORD_POLICY_VIOLATION':
    case 'PASSWORD_TOO_SHORT':
    case 'PASSWORD_TOO_LONG':
      return 'admin.auth.error.weakPassword';
    case 'PASSWORD_COMPROMISED':
      return 'admin.auth.error.compromisedPassword';
    default:
      return 'admin.auth.error.unknown';
  }
}

/**
 * Keeps a post-sign-in destination only when it is a path inside the admin (no open
 * redirect to another site).
 *
 * @param value - The `redirect` search parameter.
 * @returns The path, or `/`.
 */
export function readSafeRedirectPath(value: unknown): string {
  return typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : '/';
}
