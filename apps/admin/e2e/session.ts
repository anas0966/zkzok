/**
 * End-to-end helpers for identity: a client address per test, and a signed-in user made
 * through the real API and Mailpit.
 * @module admin-e2e
 */
import { randomInt, randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import { waitForEmail } from '@zkzok/testing';
import sharedAr from '@zkzok/i18n/messages/ar.json' with { type: 'json' };
import sharedEn from '@zkzok/i18n/messages/en.json' with { type: 'json' };
import activityAr from '../messages/activity/ar.json' with { type: 'json' };
import activityEn from '../messages/activity/en.json' with { type: 'json' };
import appsAr from '../messages/apps/ar.json' with { type: 'json' };
import billingAr from '../messages/billing/ar.json' with { type: 'json' };
import billingEn from '../messages/billing/en.json' with { type: 'json' };
import appsEn from '../messages/apps/en.json' with { type: 'json' };
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import inventoryAr from '../messages/inventory/ar.json' with { type: 'json' };
import inventoryEn from '../messages/inventory/en.json' with { type: 'json' };
import onlineStoreAr from '../messages/online-store/ar.json' with { type: 'json' };
import onlineStoreEn from '../messages/online-store/en.json' with { type: 'json' };
import domainsAr from '../messages/domains/ar.json' with { type: 'json' };
import domainsEn from '../messages/domains/en.json' with { type: 'json' };
import ordersAr from '../messages/orders/ar.json' with { type: 'json' };
import ordersEn from '../messages/orders/en.json' with { type: 'json' };
import customersAr from '../messages/customers/ar.json' with { type: 'json' };
import notificationsAr from '../messages/notifications/ar.json' with { type: 'json' };
import notificationsEn from '../messages/notifications/en.json' with { type: 'json' };
import customersEn from '../messages/customers/en.json' with { type: 'json' };
import salesAr from '../messages/sales/ar.json' with { type: 'json' };
import salesEn from '../messages/sales/en.json' with { type: 'json' };
import verificationAr from '../messages/verification/ar.json' with { type: 'json' };
import verificationEn from '../messages/verification/en.json' with { type: 'json' };
import productsAr from '../messages/products/ar.json' with { type: 'json' };
import productsEn from '../messages/products/en.json' with { type: 'json' };

/** The admin's texts with the shared ones (`common.*`), per language (tests find elements by them). */
export const TEXT = {
  ar: {
    ...sharedAr,
    ...ar,
    ...productsAr,
    ...inventoryAr,
    ...activityAr,
    ...onlineStoreAr,
    ...domainsAr,
    ...salesAr,
    ...verificationAr,
    ...ordersAr,
    ...customersAr,
    ...notificationsAr,
    ...appsAr,
    ...billingAr,
  },
  en: {
    ...sharedEn,
    ...en,
    ...productsEn,
    ...inventoryEn,
    ...activityEn,
    ...onlineStoreEn,
    ...domainsEn,
    ...salesEn,
    ...verificationEn,
    ...ordersEn,
    ...customersEn,
    ...notificationsEn,
    ...appsEn,
    ...billingEn,
  },
} as const;

/**
 * Where Playwright opens the built admin (served on 127.0.0.1, playwright.config.ts). The
 * name `localhost` is required: passkeys cannot use an IP address as their site (P1-03).
 */
export const ADMIN_URL = 'http://localhost:4320';

/** Password every test user gets; meets the policy (8+ characters with a number). */
export const TEST_PASSWORD = 'e2e password 1';

/** Each page's client address, for the requests a test sends itself. */
const CLIENT_ADDRESSES = new WeakMap<Page, string>();

/**
 * Gives the page its own client address (forwarded by the trusted admin proxy), so tests
 * running in parallel do not share per-address rate limits.
 *
 * @param page - The test page.
 * @returns Resolves once set.
 */
export async function useOwnClientAddress(page: Page): Promise<void> {
  const address = `198.18.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`;
  CLIENT_ADDRESSES.set(page, address);
  // Only the admin's own requests carry it: on cross-origin ones (images, uploads, P2-04) a
  // custom header makes the browser ask for CORS permission no real browser would need.
  await page
    .context()
    .route(`${ADMIN_URL}/**`, (route) =>
      route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': address } }),
    );
}

/**
 * Headers for requests the test sends itself (not the browser): the admin's origin and the
 * page's client address.
 *
 * @param page - The test page.
 * @returns The headers.
 */
export function readClientHeaders(page: Page): Record<string, string> {
  const address = CLIENT_ADDRESSES.get(page);
  return { origin: ADMIN_URL, ...(address ? { 'x-forwarded-for': address } : {}) };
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
export async function requestGraphqlAsPage(
  page: Page,
  query: string,
  variables: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await page.request.post(`${ADMIN_URL}/api/graphql`, {
    headers: { ...readClientHeaders(page), 'content-type': 'application/json' },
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
        // A second market for the product editor's prices by market (P2-05).
        otherMarkets: ['SA'],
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
  const headers = readClientHeaders(page);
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

/** The admin's texts in one language. */
export type AdminText = (typeof TEXT)['en'];

/** Below this width the admin uses the phone layout: tab bar, "More" page, no sidebar. */
const PHONE_LAYOUT_MAX_WIDTH = 767;

/**
 * Whether the page shows the phone layout (P1-11, Figma 213 and 224b).
 *
 * @param page - The test page.
 * @returns True on a phone-sized viewport.
 */
export function isPhoneLayout(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) <= PHONE_LAYOUT_MAX_WIDTH;
}

/**
 * Opens the phone's "More" page from its tab bar.
 *
 * @param page - The test page.
 * @param text - The admin's texts in the page language.
 * @returns Resolves once the page is open.
 */
export async function openMorePage(page: Page, text: AdminText): Promise<void> {
  await page
    .getByRole('navigation', { name: text['admin.navigation'] })
    .getByRole('link', { name: text['admin.nav.more'] })
    .click();
  await page.getByRole('heading', { name: text['admin.nav.more'] }).waitFor();
}

/**
 * Opens an account page (stores, subscriptions, team): from the sidebar on a computer,
 * from the "More" page on a phone.
 *
 * @param page - The test page.
 * @param text - The admin's texts in the page language.
 * @param label - The link's name.
 * @returns Resolves after the click.
 */
export async function openAccountPage(page: Page, text: AdminText, label: string): Promise<void> {
  if (isPhoneLayout(page)) {
    await openMorePage(page, text);
    await page.getByRole('main').getByRole('link', { name: label }).click();
    return;
  }
  await page
    .getByRole('navigation', { name: text['admin.navigation'] })
    .getByRole('link', { name: label })
    .click();
}

/**
 * Makes a store the current one: from the sidebar on a computer, from the top bar's menu on
 * a phone.
 *
 * @param page - The test page.
 * @param text - The admin's texts in the page language.
 * @param storeName - The store's name.
 * @returns Resolves after the choice.
 */
export async function switchToStore(page: Page, text: AdminText, storeName: string): Promise<void> {
  if (isPhoneLayout(page)) {
    await page.getByRole('button', { name: text['admin.mobile.switchStore'] }).click();
    await page.getByRole('menuitem', { name: storeName }).first().click();
    return;
  }
  await page
    .getByRole('navigation', { name: text['admin.navigation'] })
    .getByRole('button', { name: storeName })
    .last()
    .click();
}

/**
 * Switches the admin's language and returns to the same page: the header button on a
 * computer, the "More" page on a phone.
 *
 * @param page - The test page.
 * @param text - The admin's texts in the current language.
 * @returns Resolves once switched.
 */
export async function switchAdminLanguage(page: Page, text: AdminText): Promise<void> {
  if (isPhoneLayout(page)) {
    await openMorePage(page, text);
    await page.getByRole('button', { name: text['admin.more.language'] }).click();
    await page.goBack();
    return;
  }
  await page.getByRole('button', { name: text['admin.otherLanguage'] }).click();
}

/**
 * Logs out: the header button on a computer, the "More" page on a phone.
 *
 * @param page - The test page.
 * @param text - The admin's texts in the page language.
 * @returns Resolves after the click.
 */
export async function signOutFromAdmin(page: Page, text: AdminText): Promise<void> {
  if (isPhoneLayout(page)) await openMorePage(page, text);
  await page.getByRole('button', { name: text['admin.account.signOut'] }).click();
}

/**
 * Matches a message with its placeholders filled. The admin wraps each value in bidi
 * isolation marks, so a value may have invisible characters around it.
 *
 * @param message - The catalog message.
 * @param values - Placeholder values.
 * @returns A pattern for the shown text.
 */
export function matchMessage(message: string, values: Record<string, string>): RegExp {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const pattern = message
    .split(/(\{\w+\})/u)
    .map((part) => {
      const name = /^\{(\w+)\}$/u.exec(part)?.[1];
      return name ? `\\W*${escape(values[name] ?? '')}\\W*` : escape(part);
    })
    .join('');
  return new RegExp(`^${pattern}$`, 'u');
}

/** What {@link createProductAsNewUser} made. */
export interface NewUserProduct {
  readonly storeId: string;
  readonly productId: string;
  readonly variantIds: string[];
}

/**
 * Signs in as a new owner with a store, opens its products, and creates a product there
 * through the API (the screens under test start from it).
 *
 * @param page - The page.
 * @param input - The product (`ProductInput`).
 * @returns The store, the product, and its variants in order.
 * @see signInAsNewUser - the owner and store.
 */
export async function createProductAsNewUser(
  page: Page,
  input: Record<string, unknown>,
): Promise<NewUserProduct> {
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/products/u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  const created = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { id variants { id } } }',
    { storeId, input },
  );
  const product = created['createProduct'] as { id: string; variants: { id: string }[] };
  return {
    storeId,
    productId: product.id,
    variantIds: product.variants.map((variant) => variant.id),
  };
}

/**
 * Closes the toasts still showing, from their close buttons: on a short phone they cover the
 * controls at the bottom of the screen for a few seconds, and a merchant taps them away
 * before reaching what is under them (P4-13).
 *
 * @param page - The admin page.
 * @returns Resolves once none shows.
 */
export async function closeToasts(page: Page): Promise<void> {
  const toasts = page.getByRole('region', { name: /F8/u }).getByRole('listitem');
  for (let left = await toasts.count(); left > 0; left = await toasts.count()) {
    await toasts.first().getByRole('button').click();
    await expect(toasts).toHaveCount(left - 1);
  }
}
