// The phone app built for the web (P6-01, P6-02, ADR-0037): the same screens through
// react-native-web, signing in against the real API the way a phone does (the preview server
// passes /api with the app's origin). Camera and notifications are checked on devices; here,
// language and direction, the theme's colours, accessibility, sign-in, the store switcher
// (214), the home (213), an order from the list to confirmed and cancelled (215–216), and
// signing out.
import { randomInt } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  TEST_PASSWORD,
  configureStoreSales,
  createFinishedStore,
  createVerifiedAccount,
  startShopperCart,
  submitCartOrder,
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
 * Runs a GraphQL operation as the signed-in request context, through the app's own path.
 *
 * @param request - The request context holding the session.
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns Its data.
 * @throws Error when the server refuses it.
 */
async function requestPhoneApi(
  request: APIRequestContext,
  query: string,
  variables: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const answered = await request.post(`${MOBILE_URL}/api/graphql`, {
    headers: { 'content-type': 'application/json' },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { query, variables },
  });
  // eslint-disable-next-line id-denylist -- `data` is the GraphQL response field's name.
  const answer = (await answered.json()) as { data?: Record<string, unknown>; errors?: unknown };
  if (answer.errors || !answer.data) throw new Error(JSON.stringify(answer.errors));
  return answer.data;
}

/**
 * Opens an account on the phone's API for this test, with its own client address (the preview
 * server and the API trust the local proxy, so tests running together do not share
 * per-address limits), and creates its store.
 *
 * @param page - The test's page.
 * @param request - The test's request context.
 * @param storeName - The store's name.
 * @returns The account's email and the store's id.
 */
async function openAccountWithStore(
  page: Page,
  request: APIRequestContext,
  storeName: string,
): Promise<{ readonly email: string; readonly storeId: string }> {
  const client = {
    'x-forwarded-for': `198.19.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`,
  };
  await page
    .context()
    .route(`${MOBILE_URL}/api/**`, (route) =>
      route.continue({ headers: { ...route.request().headers(), ...client } }),
    );
  const email = await createVerifiedAccount(request, `${MOBILE_URL}/api/auth`, client);
  const storeId = await createFinishedStore(
    (query, variables) => requestPhoneApi(request, query, variables),
    { name: storeName, subdomainPrefix: 'phone' },
  );
  return { email, storeId };
}

test('signs in, opens a store’s home from the switcher, and signs out from More, in the phone language', async ({
  page,
  request,
}, testInfo) => {
  const { locale, dir, colorScheme } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { email } = await openAccountWithStore(page, request, 'Phone Store');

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

test('confirms and cancels a real order from the orders tab, in the phone language', async ({
  page,
  request,
}, testInfo) => {
  // An account, a selling store and an order placed through the shop come first.
  test.setTimeout(90_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { email, storeId } = await openAccountWithStore(page, request, 'Order Store');
  // A product, the store's shipping and payments, and a cash-on-delivery order from the shop.
  const product = await requestPhoneApi(
    request,
    'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { variants { id } } }',
    {
      storeId,
      input: {
        title: 'Linen Shirt',
        status: 'active',
        variants: [{ priceMinor: 49_000, trackQuantity: false }],
      },
    },
  );
  const variantId =
    (product['createProduct'] as { variants: { id: string }[] }).variants[0]?.id ?? '';
  await configureStoreSales(
    (query, variables) => requestPhoneApi(request, query, variables),
    storeId,
  );
  const cart = await startShopperCart(request, storeId, variantId);
  const order = await submitCartOrder(request, storeId, cart, {
    firstName: 'Rana',
    paymentMethod: 'cod',
  });

  await page.goto(MOBILE_URL);
  await page.getByLabel(text['mobile.auth.email']).fill(email);
  await page.getByLabel(text['mobile.auth.password']).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: text['mobile.auth.signIn.submit'] }).click();
  await page.getByRole('button', { name: /Order Store/u }).click();
  // The home sends to the order waiting for its call.
  await page.getByText(text['mobile.home.recent.title']).waitFor();
  await page.getByRole('tab', { name: text['mobile.tabs.orders'] }).click();
  // The list's row (the home, still mounted behind, lists the order too).
  const row = page.getByRole('button', {
    name: new RegExp(
      `#.?${String(order.number)}.? · .*${text['mobile.orders.badge.toConfirm']}$`,
      'u',
    ),
  });
  await expect(row).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  await row.click();
  await page.getByRole('button', { name: text['mobile.order.action.confirm'] }).click();
  await expect(page.getByText(text['mobile.order.confirmMessage'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['mobile.order.action.confirm'] }).last().click();
  // Confirmed: it now waits to ship, and can still be cancelled.
  await expect(
    page.getByRole('button', { name: text['mobile.order.action.fulfill'] }),
  ).toBeVisible();
  await page.getByRole('button', { name: text['mobile.order.action.cancel'] }).click();
  await page.getByLabel(text['mobile.order.cancelReason']).fill('Customer asked');
  await page.getByRole('button', { name: text['mobile.order.action.cancel'] }).last().click();
  await expect(
    page.getByText(text['mobile.orders.badge.cancelled'], { exact: true }).last(),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: text['mobile.order.action.cancel'] })).toHaveCount(
    0,
  );
});
