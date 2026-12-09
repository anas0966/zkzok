/**
 * Refuses an authenticator code that already worked for the same person (P1-10). Better Auth
 * accepts a code for its whole window (the step before, the current one and the next), so a
 * code seen over someone's shoulder would open a second session. Used codes are kept in the
 * verification table for that window and then expire.
 * @module identity
 */
import { APIError, getSessionFromCtx } from 'better-auth/api';

/** Path of the authenticator-code check (sign-in and turning two-factor on). */
export const TOTP_VERIFY_PATH = '/two-factor/verify-totp';

/** How long a used code stays refused: three 30-second steps. */
export const TOTP_REPLAY_WINDOW_SECONDS = 90;

/** Better Auth's cookie that carries a sign-in waiting for its second step. */
const TWO_FACTOR_COOKIE = 'two_factor';

/** The request context Better Auth hands to hooks. */
type AuthHookContext = Parameters<typeof getSessionFromCtx>[0];

/**
 * The key a used code is kept under; one per person and code.
 *
 * @param userId - The person who used the code.
 * @param code - The six-digit code.
 * @returns The verification identifier.
 */
export function buildTotpReplayKey(userId: string, code: string): string {
  return `totp-used:${userId}:${code}`;
}

/**
 * Finds whose code is being checked: the signed-in person (turning two-factor on) or the
 * person whose sign-in waits for its second step (the signed `two_factor` cookie).
 *
 * @param context - The hook context.
 * @returns The user id, or `null` when neither is present (Better Auth then refuses anyway).
 * @see refuseReusedTotpCode - the caller.
 */
async function findTotpUserId(context: AuthHookContext): Promise<string | null> {
  const session = await getSessionFromCtx(context).catch(() => null);
  if (session) return session.user.id;
  const cookie = context.context.createAuthCookie(TWO_FACTOR_COOKIE);
  const pending = await context.getSignedCookie(cookie.name, context.context.secret);
  if (!pending) return null;
  const challenge = await context.context.internalAdapter.findVerificationValue(pending);
  return challenge ? challenge.value : null;
}

/**
 * Reads the code from the request body, if it is a string.
 *
 * @param context - The hook context.
 * @returns The code, or `null`.
 */
function readTotpCode(context: AuthHookContext): string | null {
  const code = (context.body as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

/**
 * Before the check: refuses a code this person already used inside its window, with the
 * same answer as a wrong code.
 *
 * @param context - The hook context of `/two-factor/verify-totp`.
 * @returns Resolves when the code is new (or there is nothing to check).
 * @throws APIError (401, `INVALID_CODE`) for a reused code.
 * @see recordUsedTotpCode - stores the code after a successful check.
 */
export async function refuseReusedTotpCode(context: AuthHookContext): Promise<void> {
  const code = readTotpCode(context);
  const userId = code ? await findTotpUserId(context) : null;
  if (!code || !userId) return;
  const used = await context.context.internalAdapter.findVerificationValue(
    buildTotpReplayKey(userId, code),
  );
  if (used && new Date(used.expiresAt).getTime() > Date.now()) {
    throw new APIError('UNAUTHORIZED', { code: 'INVALID_CODE', message: 'Invalid code' });
  }
}

/**
 * After a successful check: keeps the code so it cannot be used again inside its window.
 *
 * @param context - The hook context of `/two-factor/verify-totp`.
 * @param userId - Whose code passed (the new session's user at sign-in).
 * @returns Resolves when stored.
 * @see refuseReusedTotpCode - reads what this stores.
 */
export async function recordUsedTotpCode(context: AuthHookContext, userId: string): Promise<void> {
  const code = readTotpCode(context);
  if (!code) return;
  await context.context.internalAdapter.createVerificationValue({
    identifier: buildTotpReplayKey(userId, code),
    value: userId,
    expiresAt: new Date(Date.now() + TOTP_REPLAY_WINDOW_SECONDS * 1000),
  });
}
