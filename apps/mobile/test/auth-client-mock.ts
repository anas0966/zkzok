/**
 * A stand-in for the Better Auth client: each call answers what the test set.
 * @module mobile
 */
import { jest } from '@jest/globals';

/** An answer as Better Auth's client gives it. */
interface Answer {
  // eslint-disable-next-line id-denylist -- Better Auth's answer field.
  data: unknown;
  error: { status?: number; code?: string } | null;
}

/** The fake client; tests set each call's answer with `mockResolvedValue`. */
export const fakeAuthClient = {
  getSession: jest.fn<() => Promise<Answer>>(),
  signIn: { email: jest.fn<(input: unknown) => Promise<Answer>>() },
  twoFactor: {
    verifyTotp: jest.fn<(input: unknown) => Promise<Answer>>(),
    verifyBackupCode: jest.fn<(input: unknown) => Promise<Answer>>(),
  },
  signOut: jest.fn<() => Promise<Answer>>(),
  getCookie: jest.fn<() => Promise<string>>(),
};

/**
 * Builds a successful answer.
 *
 * @param value - The data.
 * @returns The answer.
 */
export function answerWith(value: unknown): Answer {
  // eslint-disable-next-line id-denylist -- Better Auth's answer field.
  return { data: value, error: null };
}

/**
 * Builds a refusal.
 *
 * @param status - HTTP status.
 * @param code - The server's code.
 * @returns The answer.
 */
export function refuseWith(status: number, code?: string): Answer {
  // eslint-disable-next-line id-denylist -- Better Auth's answer field.
  return { data: null, error: { status, ...(code ? { code } : {}) } };
}
