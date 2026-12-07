/**
 * Password strength rules (screens 01 and 52). Pure and dependency-free, so the admin shows
 * the same rules live that the server enforces.
 * @module identity
 */

/** Fewest characters a password may have. */
export const PASSWORD_MIN_LENGTH = 8;

/** Most characters a password may have (bounds hashing cost). */
export const PASSWORD_MAX_LENGTH = 128;

/** A rule a password breaks; the admin translates each as `auth.password.<problem>`. */
export type PasswordPolicyProblem = 'tooShort' | 'tooLong' | 'missingDigit';

/**
 * Lists every strength rule the password breaks, in display order.
 * Length counts Unicode code points, so an Arabic or emoji character counts once.
 *
 * @param password - The candidate password.
 * @returns The broken rules; empty when the password is acceptable.
 */
export function findPasswordPolicyProblems(password: string): PasswordPolicyProblem[] {
  const problems: PasswordPolicyProblem[] = [];
  const length = Array.from(password).length;
  if (length < PASSWORD_MIN_LENGTH) problems.push('tooShort');
  if (length > PASSWORD_MAX_LENGTH) problems.push('tooLong');
  if (!/\p{Nd}/u.test(password)) problems.push('missingDigit');
  return problems;
}
