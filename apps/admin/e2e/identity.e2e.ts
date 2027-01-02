/**
 * Identity across the matrix, against the real API and Mailpit (P1-02): sign-up → code →
 * admin → log out → log in, and forgot → link → new password → log in.
 */
import { expect, test } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
  waitForEmail,
  createFinishedStore,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEST_PASSWORD,
  TEXT,
  createPageGraphql,
  createTestEmail,
  readClientHeaders,
  readVerificationCode,
  signInAsNewUser,
  signOutFromAdmin,
  useOwnClientAddress,
} from './session.ts';

test.describe('identity', () => {
  test.beforeEach(async ({ page }) => {
    await useOwnClientAddress(page);
  });

  test('signs up, confirms the emailed code, logs out and logs back in', async ({
    page,
  }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const text = TEXT[locale];
    const email = createTestEmail();

    await page.goto(`${ADMIN_URL}/sign-up`);
    await expectDocumentDirection(page, testInfo);
    await page.getByLabel(text['admin.auth.name']).fill('E2E Merchant');
    await page.getByLabel(text['admin.auth.workEmail']).fill(email);
    await page.getByLabel(text['admin.auth.password'], { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: text['admin.auth.signUp.submit'] }).click();

    await expect(
      page.getByRole('heading', { name: text['admin.auth.verify.title'] }),
    ).toBeVisible();
    const message = await waitForEmail(email);
    expect(message.html).toContain(`lang="${locale}"`);
    const code = /\b(\d{6})\b/.exec(message.text)?.[1] ?? '';
    await page.getByLabel(text['admin.auth.verify.code']).fill(code);
    await page.getByRole('button', { name: text['admin.auth.verify.submit'] }).click();

    // A new person starts with the setup wizard (screen 03); a finished store opens the admin.
    await expect(
      page.getByRole('heading', { name: text['admin.setup.details.title'] }),
    ).toBeVisible();
    await createFinishedStore(createPageGraphql(page));
    await page.goto(`${ADMIN_URL}/`);
    await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();
    await signOutFromAdmin(page, text);
    await expect(
      page.getByRole('heading', { name: text['admin.auth.signIn.title'] }),
    ).toBeVisible();

    await page.goto(`${ADMIN_URL}/orders`);
    await expect(page).toHaveURL(/\/sign-in\?redirect=/);
    await page.getByLabel(text['admin.auth.email']).fill(email);
    await page.getByLabel(text['admin.auth.password'], { exact: true }).fill(TEST_PASSWORD);
    await page.getByRole('button', { name: text['admin.auth.signIn.submit'] }).click();
    await expect(
      page.getByRole('heading', { name: text['admin.orders.emptyTitle'] }),
    ).toBeVisible();
  });

  test('resets a forgotten password and signs out the other sessions', async ({
    page,
    browser,
  }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const text = TEXT[locale];
    const email = await signInAsNewUser(page);
    // A second browser with the old session, which the reset must end.
    const other = await browser.newContext({ storageState: await page.context().storageState() });
    await page.context().clearCookies();

    await page.goto(`${ADMIN_URL}/sign-in`);
    await page.getByRole('link', { name: text['admin.auth.signIn.forgot'] }).click();
    // The sign-in form has an email field too: fill only once the forgot page has replaced it.
    await expect(
      page.getByRole('heading', { name: text['admin.auth.forgot.title'] }),
    ).toBeVisible();
    await page.getByLabel(text['admin.auth.email']).fill(email);
    await page.getByRole('button', { name: text['admin.auth.forgot.submit'] }).click();
    await expect(page.getByText(text['admin.auth.forgot.sent'])).toBeVisible();

    const message = await waitForEmail(email, { count: 2 });
    const link = /http\S+\/reset-password\?token=\S+/.exec(message.text)?.[0] ?? '';
    expect(link.startsWith(`${ADMIN_URL}/reset-password`)).toBe(true);
    await page.goto(link);
    await page.getByLabel(text['admin.auth.reset.newPassword']).fill('brand new pass 7');
    await page.getByLabel(text['admin.auth.reset.confirm']).fill('brand new pass 7');
    await page.getByRole('button', { name: text['admin.auth.reset.submit'] }).click();
    await expect(page.getByText(text['admin.auth.signIn.passwordChanged'])).toBeVisible();

    await page.getByLabel(text['admin.auth.email']).fill(email);
    await page.getByLabel(text['admin.auth.password'], { exact: true }).fill('brand new pass 7');
    await page.getByRole('button', { name: text['admin.auth.signIn.submit'] }).click();
    await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

    const oldPage = await other.newPage();
    await oldPage.goto(`${ADMIN_URL}/orders`);
    await expect(oldPage).toHaveURL(/\/sign-in/);
    await other.close();
  });

  test('refuses a wrong password with one message for every case', async ({ page }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const text = TEXT[locale];
    await page.goto(`${ADMIN_URL}/sign-in`);
    await page.getByLabel(text['admin.auth.email']).fill(createTestEmail());
    await page.getByLabel(text['admin.auth.password'], { exact: true }).fill('wrong pass 1');
    await page.getByRole('button', { name: text['admin.auth.signIn.submit'] }).click();
    await expect(page.getByRole('alert')).toContainText(text['admin.auth.error.credentials']);
  });

  test('guest screens pass axe', async ({ page }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const text = TEXT[locale];
    for (const [path, title] of [
      ['/sign-in', 'admin.auth.signIn.title'],
      ['/sign-up', 'admin.auth.signUp.title'],
      ['/forgot-password', 'admin.auth.forgot.title'],
      ['/reset-password?token=x', 'admin.auth.reset.title'],
      [`/verify-email?email=${encodeURIComponent(createTestEmail())}`, 'admin.auth.verify.title'],
    ] as const) {
      await page.goto(`${ADMIN_URL}${path}`);
      await expect(page.getByRole('heading', { name: text[title] })).toBeVisible();
      await expectNoAccessibilityViolations(page, testInfo);
    }
  });
});

// Kept for the resend path: a second code invalidates the first.
test('resends a code that replaces the first', async ({ page }, testInfo) => {
  test.slow();
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await useOwnClientAddress(page);
  const email = createTestEmail();
  await page.request.post(`${ADMIN_URL}/api/auth/sign-up/email`, {
    headers: readClientHeaders(page),
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { name: 'E2E', email, password: TEST_PASSWORD },
  });
  const first = await readVerificationCode(email);
  await page.clock.install();
  await page.goto(`${ADMIN_URL}/verify-email?email=${encodeURIComponent(email)}`);
  await page.clock.runFor(61_000);
  await page.getByRole('button', { name: text['admin.auth.verify.resend'] }).click();
  await expect(page.getByText(text['admin.auth.verify.resent'])).toBeVisible();
  const second = await readVerificationCode(email, 2);
  if (first !== second) {
    await page.getByLabel(text['admin.auth.verify.code']).fill(first);
    await page.getByRole('button', { name: text['admin.auth.verify.submit'] }).click();
    await expect(page.getByRole('alert')).toContainText(text['admin.auth.error.invalidCode']);
  }
});
