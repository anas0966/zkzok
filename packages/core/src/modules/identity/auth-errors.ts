/**
 * What a failed identity request means to the person, for every client: the admin and the
 * phone app show their own words for the same kinds (P6-02). No server code, so the clients'
 * bundles take it alone (`@zkzok/core/identity/auth-errors`).
 * @module identity
 */

/** The kinds of identity failure a form tells apart. */
export const AUTH_ERROR_KINDS = [
  'credentials',
  'rateLimited',
  'network',
  'invalidCode',
  'invalidToken',
  'weakPassword',
  'compromisedPassword',
  'wrongPassword',
  'locked',
  'challengeExpired',
  'passkeyCancelled',
  'passkeyExists',
  'passkeyFailed',
  'unknown',
] as const;

/** One kind of identity failure. */
export type AuthErrorKind = (typeof AUTH_ERROR_KINDS)[number];

/** Better Auth's codes (and ours) by the kind they are shown as. */
const KINDS_BY_CODE: Readonly<Record<string, AuthErrorKind>> = {
  INVALID_CODE: 'invalidCode',
  INVALID_BACKUP_CODE: 'invalidCode',
  INVALID_OTP: 'invalidCode',
  OTP_EXPIRED: 'invalidCode',
  TOO_MANY_ATTEMPTS: 'invalidCode',
  INVALID_TOKEN: 'invalidToken',
  PASSWORD_POLICY_VIOLATION: 'weakPassword',
  PASSWORD_TOO_SHORT: 'weakPassword',
  PASSWORD_TOO_LONG: 'weakPassword',
  PASSWORD_COMPROMISED: 'compromisedPassword',
  INVALID_PASSWORD: 'wrongPassword',
  ACCOUNT_TEMPORARILY_LOCKED: 'locked',
  INVALID_TWO_FACTOR_COOKIE: 'challengeExpired',
  PASSKEY_CANCELLED: 'passkeyCancelled',
  AUTH_CANCELLED: 'passkeyCancelled',
  REGISTRATION_CANCELLED: 'passkeyCancelled',
  PASSKEY_EXISTS: 'passkeyExists',
  PREVIOUSLY_REGISTERED: 'passkeyExists',
  PASSKEY_FAILED: 'passkeyFailed',
  PASSKEY_NOT_FOUND: 'passkeyFailed',
  AUTHENTICATION_FAILED: 'passkeyFailed',
  CHALLENGE_NOT_FOUND: 'passkeyFailed',
  FAILED_TO_VERIFY_REGISTRATION: 'passkeyFailed',
  FAILED_TO_UPDATE_PASSKEY: 'passkeyFailed',
};

/**
 * Classifies a failed identity request by its status and code. Sign-in refuses an unknown
 * email and a wrong password alike (a 401 with no known code), so neither is told apart.
 *
 * @param status - HTTP status, 0 when the server could not be reached.
 * @param code - The server's error code, if any.
 * @returns The kind of failure.
 */
export function readAuthErrorKind(status: number, code: string | undefined): AuthErrorKind {
  if (status === 0 || status >= 500) return 'network';
  if (status === 429) return 'rateLimited';
  const known = code === undefined ? undefined : KINDS_BY_CODE[code];
  if (known) return known;
  return status === 401 ? 'credentials' : 'unknown';
}
