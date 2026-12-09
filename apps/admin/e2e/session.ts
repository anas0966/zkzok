/**
 * End-to-end helpers for identity: a client address per test, and a signed-in user made
 * through the real API and Mailpit.
 * @module admin-e2e
 */
import { randomInt, randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { waitForEmail } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

/** The admin's own texts, per language (tests find elements by them). */
export const TEXT = { ar, en } as const;

/**
 * Where Playwright opens the built admin (served on 127.0.0.1, playwright.config.ts). The
 * name `localhost` is required: passkeys cannot use an IP address as their site (P1-03).
 */
export const ADMIN_URL = 'http://localhost:4320';

/** Password every test user gets; meets the policy (8+ characters with a number). */
export const TEST_PASSWORD = 'e2e password 1';

/**
 * Gives the page its own client address (forwarded by the trusted admin proxy), so tests
 * running in parallel do not share per-address rate limits.
 *
 * @param page - The test page.
 * @returns Resolves once set.
 */
export async function useOwnClientAddress(page: Page): Promise<void> {
  const address = `198.18.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`;
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': address });
}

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
 */
export async function readVerificationCode(email: string, count = 1): Promise<string> {
  const message = await waitForEmail(email, { count });
  const code = /\b(\d{6})\b/.exec(message.text)?.[1];
  if (!code) throw new Error('no code in the verification email');
  return code;
}

/**
 * Runs one GraphQL operation as the signed-in page.
 *
 * @param page - The test page.
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The `data` of the answer.
 * @throws Error when the API answers with errors.
 */
async function requestGraphqlAsPage(
  page: Page,
  query: string,
  variables: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await page.request.post(`${ADMIN_URL}/api/graphql`, {
    headers: { origin: ADMIN_URL, 'content-type': 'application/json' },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { query, variables },
  });
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  const answer = (await response.json()) as { data?: Record<string, unknown>; errors?: unknown[] };
  if (answer.errors || !answer.data)
    throw new Error(`GraphQL refused: ${JSON.stringify(answer.errors)}`);
  return answer.data;
}

/**
 * Finishes the setup wizard through the API (screens 03–05), so a test can start in the admin.
 *
 * @param page - The signed-in test page.
 * @returns The store's id.
 * @throws Error when a step is refused.
 */
export async function createFinishedStore(page: Page): Promise<string> {
  const created = await requestGraphqlAsPage(
    page,
    'mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }',
    {
      input: {
        name: 'E2E Store',
        subdomain: `e2e-${randomUUID().slice(0, 8)}`,
        industry: 'fashion',
        country: 'JO',
        sellingStage: 'starting',
      },
    },
  );
  const { id } = created['createStore'] as { id: string };
  await requestGraphqlAsPage(
    page,
    'mutation ($id: ID!, $input: StoreMarketsInput!) { updateStoreMarkets(storeId: $id, input: $input) { id } }',
    {
      id,
      input: {
        languages: ['ar', 'en'],
        defaultLanguage: 'ar',
        currencies: ['JOD', 'USD'],
        defaultCurrency: 'JOD',
        primaryMarket: 'JO',
        otherMarkets: [],
      },
    },
  );
  await requestGraphqlAsPage(
    page,
    'mutation ($id: ID!) { chooseStorePlan(storeId: $id, input: { plan: pro, billingInterval: monthly }) { id } }',
    { id },
  );
  return id;
}

/**
 * Creates and confirms an account through the API; the page's browser context then holds
 * its session cookie. By default the person also gets a finished store, so the admin opens
 * on its home page rather than the setup wizard.
 *
 * @param page - The test page (its request context shares cookies with the browser).
 * @param options - `withStore: false` leaves the person without a store (wizard tests).
 * @returns The new user's email.
 * @throws Error when a step is refused.
 * @see createFinishedStore - the store.
 */
export async function signInAsNewUser(
  page: Page,
  { withStore = true }: { readonly withStore?: boolean } = {},
): Promise<string> {
  await useOwnClientAddress(page);
  const email = createTestEmail();
  const headers = { origin: ADMIN_URL };
  const signUp = await page.request.post(`${ADMIN_URL}/api/auth/sign-up/email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { name: 'E2E Merchant', email, password: TEST_PASSWORD },
  });
  if (!signUp.ok()) throw new Error(`sign-up answered ${String(signUp.status())}`);
  const otp = await readVerificationCode(email);
  const verify = await page.request.post(`${ADMIN_URL}/api/auth/email-otp/verify-email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { email, otp },
  });
  if (!verify.ok()) throw new Error(`verify answered ${String(verify.status())}`);
  if (withStore) await createFinishedStore(page);
  return email;
}
