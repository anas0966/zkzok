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
  /** Whether sign-in asks for an authenticator code (P1-03). */
  readonly twoFactorEnabled: boolean;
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
 * How long a session read sent early (`startSessionReadEarly`) may stand in for the app's own,
 * in milliseconds: the first screen's load, not a later visit.
 */
export const EARLY_SESSION_ANSWER_MS = 10_000;

/** The session read sent before the app's code loaded, until the app takes it. */
let earlySessionAnswer: { readonly sentAt: number; readonly answer: Promise<Response> } | undefined;

/**
 * Posts (or gets) one identity route with the shown language.
 *
 * @param path - Route under `/api/auth`.
 * @param body - JSON body; omitted for a GET.
 * @returns The server's response.
 */
function sendAuthRequest(path: string, body?: Record<string, unknown>): Promise<Response> {
  return fetch(`${AUTH_BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    credentials: 'same-origin',
    headers: {
      accept: 'application/json',
      'accept-language': document.documentElement.lang || 'ar',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

/**
 * Reads the session before the app's code has loaded (P4-01: from the early entry); the
 * app's first `fetchSession` uses this answer instead of asking again.
 *
 * @returns Nothing; the answer waits for `fetchSession`.
 * @see fetchSession - uses it.
 */
export function startSessionReadEarly(): void {
  const answer = sendAuthRequest('/get-session');
  // A failure is met by the read that takes the answer (or by nobody).
  answer.catch(() => undefined);
  earlySessionAnswer = { sentAt: Date.now(), answer };
}

/**
 * Takes the early session answer, once, if it is still fresh.
 *
 * @returns The answer on its way, or `undefined`.
 */
function consumeEarlySessionAnswer(): Promise<Response> | undefined {
  const early = earlySessionAnswer;
  earlySessionAnswer = undefined;
  return early && Date.now() - early.sentAt <= EARLY_SESSION_ANSWER_MS ? early.answer : undefined;
}

/**
 * Sends one request to an identity route and reads its JSON answer.
 *
 * @param path - Route under `/api/auth`, e.g. `/sign-in/email`.
 * @param body - JSON body; omitted for a GET.
 * @param early - An answer already on its way for this request.
 * @returns The parsed answer (`null` when empty).
 * @throws AuthRequestError on a refused request or when the server cannot be reached.
 */
async function requestAuth(
  path: string,
  body?: Record<string, unknown>,
  early?: Promise<Response>,
): Promise<unknown> {
  let response: Response;
  try {
    response = await (early ?? sendAuthRequest(path, body));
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
 * @see startSessionReadEarly - an answer asked for before the app loaded.
 */
export async function fetchSession(): Promise<SessionUser | null> {
  const session = (await requestAuth('/get-session', undefined, consumeEarlySessionAnswer())) as {
    user?: SessionUser;
  } | null;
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
 * Creates the account of someone joining from an invitation link (screen 55): the address
 * comes from the invitation, so no email code is needed, and they are signed in at once.
 *
 * @param input - The link's token, their name and a password.
 * @returns Resolves once signed in.
 * @throws AuthRequestError `INVITATION_INVALID`, `USER_EXISTS` (409), `PASSWORD_POLICY_VIOLATION`.
 */
export async function signUpFromInvitation(input: {
  token: string;
  name: string;
  password: string;
}): Promise<void> {
  await requestAuth('/invitation/sign-up', input);
}

/** What the first sign-in step leads to. */
export interface SignInResult {
  /** True when an authenticator code is still needed (screen 54); no session yet. */
  readonly twoFactorRequired: boolean;
}

/**
 * Signs in (screen 50). With two-factor on, no session is opened until
 * `verifyTwoFactorCode` or `verifyBackupCode` succeeds.
 *
 * @param input - Email, password, and whether to stay signed in for 30 days.
 * @returns Whether a second step is needed.
 * @throws AuthRequestError 401 for wrong credentials, 403 `EMAIL_NOT_VERIFIED`.
 * @see verifyTwoFactorCode - the second step.
 */
export async function signInWithEmail(input: {
  email: string;
  password: string;
  rememberMe: boolean;
}): Promise<SignInResult> {
  const answer = (await requestAuth('/sign-in/email', input)) as {
    twoFactorRedirect?: unknown;
  } | null;
  return { twoFactorRequired: answer?.twoFactorRedirect === true };
}

/** A two-factor setup in progress: the link for the QR code, and the backup codes. */
export interface TwoFactorEnrollment {
  /** `otpauth://totp/…` link; holds the secret, shown once. */
  readonly totpUri: string;
  /** One-time codes for when the phone is not at hand. */
  readonly backupCodes: readonly string[];
}

/**
 * Starts the two-factor setup (screen 53, step 1). Nothing changes for sign-in until
 * `confirmTwoFactorSetup` gets a correct code.
 *
 * @param password - The current password.
 * @returns The QR link and the backup codes.
 * @throws AuthRequestError 400 `INVALID_PASSWORD`.
 * @see confirmTwoFactorSetup - completes it.
 */
export async function enableTwoFactor(password: string): Promise<TwoFactorEnrollment> {
  const answer = (await requestAuth('/two-factor/enable', { password })) as {
    totpURI: string;
    backupCodes: string[];
  };
  return { totpUri: answer.totpURI, backupCodes: answer.backupCodes };
}

/**
 * Completes the setup with the first code from the app (screen 53); turns two-factor on.
 *
 * @param code - The 6 digits the app shows.
 * @returns Resolves once on.
 * @throws AuthRequestError 401 `INVALID_CODE`.
 */
export async function confirmTwoFactorSetup(code: string): Promise<void> {
  await requestAuth('/two-factor/verify-totp', { code });
}

/**
 * Second sign-in step with the app code (screen 54).
 *
 * @param code - The 6 digits the app shows.
 * @param trustDevice - Skip this step on this browser for 30 days.
 * @returns Resolves once the session is open.
 * @throws AuthRequestError `INVALID_CODE`, `ACCOUNT_TEMPORARILY_LOCKED`, `INVALID_TWO_FACTOR_COOKIE`.
 */
export async function verifyTwoFactorCode(code: string, trustDevice: boolean): Promise<void> {
  await requestAuth('/two-factor/verify-totp', { code, trustDevice });
}

/**
 * Second sign-in step with a backup code (screen 54); each code works once.
 *
 * @param code - One of the backup codes.
 * @param trustDevice - Skip this step on this browser for 30 days.
 * @returns Resolves once the session is open.
 * @throws AuthRequestError `INVALID_BACKUP_CODE`, `ACCOUNT_TEMPORARILY_LOCKED`.
 */
export async function verifyBackupCode(code: string, trustDevice: boolean): Promise<void> {
  await requestAuth('/two-factor/verify-backup-code', { code: code.trim(), trustDevice });
}

/**
 * Replaces the backup codes; the old ones stop working.
 *
 * @param password - The current password.
 * @returns The new codes, shown once.
 * @throws AuthRequestError 400 `INVALID_PASSWORD`.
 */
export async function replaceBackupCodes(password: string): Promise<readonly string[]> {
  const answer = (await requestAuth('/two-factor/generate-backup-codes', { password })) as {
    backupCodes: string[];
  };
  return answer.backupCodes;
}

/**
 * Turns two-factor off; sign-in is one step again.
 *
 * @param password - The current password.
 * @returns Resolves once off.
 * @throws AuthRequestError 400 `INVALID_PASSWORD`.
 */
export async function disableTwoFactor(password: string): Promise<void> {
  await requestAuth('/two-factor/disable', { password });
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
  | 'admin.auth.error.wrongPassword'
  | 'admin.auth.error.locked'
  | 'admin.auth.error.challengeExpired'
  | 'admin.auth.error.passkeyCancelled'
  | 'admin.auth.error.passkeyExists'
  | 'admin.auth.error.passkeyFailed'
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
  switch (error.code) {
    case 'INVALID_CODE':
    case 'INVALID_BACKUP_CODE':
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
    case 'INVALID_PASSWORD':
      return 'admin.auth.error.wrongPassword';
    case 'ACCOUNT_TEMPORARILY_LOCKED':
      return 'admin.auth.error.locked';
    case 'INVALID_TWO_FACTOR_COOKIE':
      return 'admin.auth.error.challengeExpired';
    case 'PASSKEY_CANCELLED':
    case 'AUTH_CANCELLED':
    case 'REGISTRATION_CANCELLED':
      return 'admin.auth.error.passkeyCancelled';
    case 'PASSKEY_EXISTS':
    case 'PREVIOUSLY_REGISTERED':
      return 'admin.auth.error.passkeyExists';
    case 'PASSKEY_FAILED':
    case 'PASSKEY_NOT_FOUND':
    case 'AUTHENTICATION_FAILED':
    case 'CHALLENGE_NOT_FOUND':
    case 'FAILED_TO_VERIFY_REGISTRATION':
    case 'FAILED_TO_UPDATE_PASSKEY':
      return 'admin.auth.error.passkeyFailed';
    default:
      // Sign-in refuses an unknown email and a wrong password alike.
      return error.status === 401 ? 'admin.auth.error.credentials' : 'admin.auth.error.unknown';
  }
}

/** One passkey as screen 84b lists it (`GET /passkey/list`). */
export interface PasskeySummary {
  readonly id: string;
  readonly name: string | null;
  /** Authenticator model, e.g. "iCloud Keychain", when known. */
  readonly provider: string | null;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

/**
 * Tells whether this browser can use passkeys with the WebAuthn JSON helpers (Chrome 129+,
 * Firefox 119+, Safari 18.4+). The passkey button and section hide otherwise.
 *
 * @returns True when passkeys can be created and used here.
 */
export function isPasskeySupported(): boolean {
  return (
    typeof PublicKeyCredential !== 'undefined' &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function'
  );
}

/**
 * Turns a browser WebAuthn failure into an `AuthRequestError`: cancelled by the person,
 * already registered on this device, or anything else.
 *
 * @param error - What `navigator.credentials` threw.
 * @returns The error to throw.
 */
function convertWebAuthnError(error: unknown): AuthRequestError {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return new AuthRequestError(400, 'PASSKEY_CANCELLED');
  }
  if (name === 'InvalidStateError') return new AuthRequestError(400, 'PASSKEY_EXISTS');
  return new AuthRequestError(400, 'PASSKEY_FAILED');
}

/**
 * Signs in with a passkey (screen 50b): the browser offers the passkeys saved for zkzok,
 * the person confirms with a fingerprint, face or PIN, and a session opens. No email or
 * password; it counts as both factors.
 *
 * @returns Resolves once the session is open.
 * @throws AuthRequestError `PASSKEY_CANCELLED`, `PASSKEY_FAILED`, or the server's refusal.
 */
export async function signInWithPasskey(): Promise<void> {
  const options = (await requestAuth(
    '/passkey/generate-authenticate-options',
  )) as PublicKeyCredentialRequestOptionsJSON;
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    });
  } catch (error) {
    throw convertWebAuthnError(error);
  }
  if (!(credential instanceof PublicKeyCredential))
    throw new AuthRequestError(400, 'PASSKEY_FAILED');
  await requestAuth('/passkey/verify-authentication', { response: credential.toJSON() });
}

/**
 * Adds a passkey on this device for the signed-in person (screen 84b).
 *
 * @returns Resolves once saved.
 * @throws AuthRequestError `PASSKEY_CANCELLED`, `PASSKEY_EXISTS`, `PASSKEY_FAILED`, or the server's refusal.
 */
export async function addPasskey(): Promise<void> {
  const options = (await requestAuth(
    '/passkey/generate-register-options',
  )) as PublicKeyCredentialCreationOptionsJSON;
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    });
  } catch (error) {
    throw convertWebAuthnError(error);
  }
  if (!(credential instanceof PublicKeyCredential))
    throw new AuthRequestError(400, 'PASSKEY_FAILED');
  await requestAuth('/passkey/verify-registration', { response: credential.toJSON() });
}

/**
 * Lists the signed-in person's passkeys, oldest first.
 *
 * @returns The passkeys.
 * @throws AuthRequestError when signed out or unreachable.
 */
export async function listPasskeys(): Promise<readonly PasskeySummary[]> {
  return ((await requestAuth('/passkey/list')) ?? []) as PasskeySummary[];
}

/**
 * Renames a passkey.
 *
 * @param id - The passkey.
 * @param name - The new label.
 * @returns Resolves once saved.
 * @throws AuthRequestError when it is not the person's passkey.
 */
export async function updatePasskeyName(id: string, name: string): Promise<void> {
  await requestAuth('/passkey/update-passkey', { id, name: name.trim() });
}

/**
 * Removes a passkey; that device can no longer sign in with it.
 *
 * @param id - The passkey.
 * @returns Resolves once removed.
 * @throws AuthRequestError when it is not the person's passkey.
 */
export async function removePasskey(id: string): Promise<void> {
  await requestAuth('/passkey/delete-passkey', { id });
}

/**
 * Reads the secret out of an `otpauth://` link for people who type it instead of scanning
 * (screen 53), in groups of four for reading.
 *
 * @param totpUri - The link from `enableTwoFactor`.
 * @returns The secret, e.g. `JBSW Y3DP EHPK 3PXP`; empty when the link has none.
 */
export function readTotpSecret(totpUri: string): string {
  try {
    const secret = new URL(totpUri).searchParams.get('secret') ?? '';
    return secret.replaceAll(/(.{4})(?=.)/g, '$1 ');
  } catch {
    return '';
  }
}
