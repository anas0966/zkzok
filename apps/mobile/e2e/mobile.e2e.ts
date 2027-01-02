// The phone app built for the web (P6-01, P6-02, ADR-0037): the same screens through
// react-native-web, signing in against the real API the way a phone does (the preview server
// passes /api with the app's origin). Camera and notifications are checked on devices; here,
// language and direction, the theme's colours, accessibility, sign-in, the store switcher
// (214) and signing out.
import { randomInt, randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  TEST_PASSWORD,
  createVerifiedAccount,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { NATIVE_TOKENS } from '../src/theme/tokens.ts';

const MOBILE_URL = 'http://127.0.0.1:4360';
const TEXT = { ar, en } as const;

/**
 * Turns `#rrggbb` into the `rgb(r, g, b)` a browser reports.
 *
 * @param hex - The colour.
 * @returns Its computed-style form.
 */
function toRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

/**
 * Creates a store for the signed-in request context, through the app's own GraphQL path.
 *
 * @param request - The request context holding the session.
 * @param name - The store's name.
 * @returns Resolves once created.
 */
async function createStoreFor(request: APIRequestContext, name: string): Promise<void> {
  const created = await request.post(`${MOBILE_URL}/api/graphql`, {
    headers: { 'content-type': 'application/json' },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: {
      query: 'mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }',
      variables: {
        input: {
          name,
          subdomain: `phone-${randomUUID().slice(0, 8)}`,
          industry: 'fashion',
          country: 'JO',
          sellingStage: 'starting',
        },
      },
    },
  });
  expect(await created.json()).not.toHaveProperty('errors');
}

test('signs in, opens a store’s home from the switcher, and signs out from More, in the phone language', async ({
  page,
  request,
}, testInfo) => {
  const { locale, dir, colorScheme } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Each test its own client address (the preview server and the API trust the local proxy),
  // so tests running together do not share per-address limits.
  const client = {
    'x-forwarded-for': `198.19.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`,
  };
  await page
    .context()
    .route(`${MOBILE_URL}/api/**`, (route) =>
      route.continue({ headers: { ...route.request().headers(), ...client } }),
    );
  const email = await createVerifiedAccount(request, `${MOBILE_URL}/api/auth`, client);
  await createStoreFor(request, 'Phone Store');

  await page.goto(MOBILE_URL);
  const title = page.getByRole('heading', { name: text['mobile.auth.signIn.title'] });
  await expect(title).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await expect(title).toHaveCSS('color', toRgb(NATIVE_TOKENS.colors[colorScheme].foreground));
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByLabel(text['mobile.auth.password']).fill('wrong password 9');
  await page.getByLabel(text['mobile.auth.email']).fill(email);
  await page.getByRole('button', { name: text['mobile.auth.signIn.submit'] }).click();
  await expect(page.getByRole('alert')).toContainText(text['mobile.auth.error.credentials']);

  await page.getByLabel(text['mobile.auth.password']).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: text['mobile.auth.signIn.submit'] }).click();
  await expect(page.getByRole('heading', { name: text['mobile.stores.title'] })).toBeVisible();
  await expect(page.getByText(/^phone-[0-9a-f]{8}\.\S+ · JO$/u)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByRole('button', { name: /Phone Store/u }).click();
  // The new store's home: nothing sold, nothing waiting, no orders yet.
  const storeSwitch = page.getByRole('button', { name: 'Phone Store', exact: true });
  await expect(storeSwitch).toBeVisible();
  await expect(page.getByText(text['mobile.home.attention.empty'])).toBeVisible();
  await expect(page.getByText(text['mobile.home.recent.empty'])).toBeVisible();
  await page.getByRole('tab', { name: text['mobile.home.period.week'] }).click();
  await expect(page.getByRole('tab', { name: text['mobile.home.period.week'] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expectNoAccessibilityViolations(page, testInfo);
  // The choice survives a new start.
  await page.reload();
  await expect(storeSwitch).toBeVisible();
  await page.getByText(text['mobile.tabs.more']).click();
  await expect(page.getByText(/Phone Store.? · /u)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByRole('button', { name: text['mobile.session.signOut'] }).click();
  await expect(title).toBeVisible();
  await page.reload();
  await expect(title).toBeVisible();
  expect(errors).toEqual([]);
});
