/**
 * Search parameters of the guest screens: one reader per screen, used by the router to
 * validate the URL and by the page to read it.
 * @module admin
 */

/** `/sign-in`: where to go afterwards, and whether a password was just changed. */
export interface SignInSearch {
  readonly redirect?: string;
  readonly reset?: 1;
}

/** `/verify-email`: the address being confirmed. */
export interface VerifyEmailSearch {
  readonly email?: string;
}

/** `/reset-password`: the token from the emailed link. */
export interface ResetPasswordSearch {
  readonly token?: string;
}

/**
 * Reads an optional, non-empty text parameter.
 *
 * @param value - The raw value.
 * @returns The text, or `undefined`.
 */
function readOptionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Reads the sign-in parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readSignInSearch(search: Record<string, unknown>): SignInSearch {
  const redirect = readOptionalText(search['redirect']);
  return {
    ...(redirect ? { redirect } : {}),
    ...(search['reset'] === 1 || search['reset'] === '1' ? { reset: 1 as const } : {}),
  };
}

/**
 * Reads the code screen's parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readVerifyEmailSearch(search: Record<string, unknown>): VerifyEmailSearch {
  const email = readOptionalText(search['email']);
  return email ? { email } : {};
}

/**
 * Reads the new-password screen's parameters.
 *
 * @param search - Raw search parameters.
 * @returns Only the valid ones.
 */
export function readResetPasswordSearch(search: Record<string, unknown>): ResetPasswordSearch {
  const token = readOptionalText(search['token']);
  return token ? { token } : {};
}
