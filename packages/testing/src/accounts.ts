/**
 * Test accounts through the API, for the end-to-end tests of every client (the admin, the
 * phone app; P6-02): a fresh address, the emailed code, and a confirmed account with its
 * session in the request context.
 * @module testing
 */
import { randomUUID } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { waitForEmail } from './mailpit.ts';

/** Password every test user gets; meets the policy (8+ characters with a number). */
export const TEST_PASSWORD = 'e2e password 1';

/**
 * Makes an address no other test uses.
 *
 * @returns A fresh `@e2e.test` address.
 */
export function createTestEmail(): string {
  return `e2e-${randomUUID()}@e2e.test`;
}

/**
 * Reads the 6-digit code from the newest verification email to an address.
 *
 * @param email - The address.
 * @param count - How many emails must exist (a resend makes a second).
 * @returns The code.
 * @throws Error when no code arrives.
 * @see waitForEmail - reads Mailpit.
 */
export async function readVerificationCode(email: string, count = 1): Promise<string> {
  const message = await waitForEmail(email, { count });
  const code = /\b(\d{6})\b/u.exec(message.text)?.[1];
  if (!code) throw new Error('no code in the verification email');
  return code;
}

/**
 * Signs up a new person and confirms the email by its code; the request context then holds
 * the session cookie.
 *
 * @param request - The request context (a page's shares the browser's cookies).
 * @param authUrl - The identity routes as the client reaches them, e.g. `…/api/auth`.
 * @param headers - Headers for each request (origin, client address).
 * @returns The new person's email.
 * @throws Error when a step is refused.
 * @see readVerificationCode - the code.
 */
export async function createVerifiedAccount(
  request: APIRequestContext,
  authUrl: string,
  headers: Record<string, string> = {},
): Promise<string> {
  const email = createTestEmail();
  const signUp = await request.post(`${authUrl}/sign-up/email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { name: 'E2E Merchant', email, password: TEST_PASSWORD },
  });
  if (!signUp.ok()) throw new Error(`sign-up answered ${String(signUp.status())}`);
  const otp = await readVerificationCode(email);
  const verify = await request.post(`${authUrl}/email-otp/verify-email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { email, otp },
  });
  if (!verify.ok()) throw new Error(`verify answered ${String(verify.status())}`);
  return email;
}
