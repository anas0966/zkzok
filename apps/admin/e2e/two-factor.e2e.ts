/**
 * Authenticator-app two-factor across the matrix, against the real API (P1-03): set up from
 * the profile with a real TOTP code, log out, log back in with an app code, then with a
 * backup code.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  generateTotpCode,
  generateUnusedTotpCode,
  readTestMatrix,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEST_PASSWORD,
  TEXT,
  readClientHeaders,
  signInAsNewUser,
  signOutFromAdmin,
} from './session.ts';

type Text = (typeof TEXT)[keyof typeof TEXT];

/**
 * Logs out from the header and signs in with the password, stopping at the second step.
 *
 * @param page - The test page.
 * @param text - Texts of the page's language.
 * @param email - The account.
 * @returns Resolves on the two-factor screen.
 */
async function signInUntilSecondStep(page: Page, text: Text, email: string): Promise<void> {
  await signOutFromAdmin(page, text);
  await expect(page.getByRole('heading', { name: text['admin.auth.signIn.title'] })).toBeVisible();
  await page.getByLabel(text['admin.auth.email']).fill(email);
  await page.getByLabel(text['admin.auth.password'], { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: text['admin.auth.signIn.submit'] }).click();
  await expect(
    page.getByRole('heading', { name: text['admin.auth.twoFactor.title'] }),
  ).toBeVisible();
}

/**
 * Signs in again and submits a backup code at the second step.
 *
 * @param page - The test page.
 * @param text - Texts of the page's language.
 * @param email - The account.
 * @param code - The backup code.
 * @param trustDevice - Whether to tick "trust this device".
 * @returns Resolves once submitted.
 */
async function submitBackupCode(
  page: Page,
  text: Text,
  email: string,
  code: string,
  trustDevice: boolean,
): Promise<void> {
  await signInUntilSecondStep(page, text, email);
  await page.getByRole('button', { name: text['admin.auth.twoFactor.useBackup'] }).click();
  await page.getByLabel(text['admin.auth.twoFactor.backupCode']).fill(code);
  if (trustDevice) {
    await page.getByRole('checkbox', { name: text['admin.auth.twoFactor.trustDevice'] }).click();
  }
  await page.getByRole('button', { name: text['admin.auth.twoFactor.submit'] }).click();
}

test('sets up two-factor, then signs in with an app code and with a backup code', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const email = await signInAsNewUser(page);

  await page.goto(`${ADMIN_URL}/profile`);
  await expect(page.getByText(text['admin.profile.security.off'], { exact: true })).toBeVisible();
  await page.getByRole('link', { name: text['admin.profile.security.turnOn'] }).click();
  await page.getByLabel(text['admin.auth.password'], { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: text['admin.twoFactorSetup.continue'] }).click();

  // The key shown for typing is the same secret an app would read from the QR code.
  await expect(page.getByRole('img', { name: text['admin.twoFactorSetup.qrLabel'] })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  const secret = (await page.locator('code').innerText()).replaceAll(' ', '');
  const setupCode = generateTotpCode(secret);
  await page.getByLabel(text['admin.twoFactorSetup.codeLabel']).fill(setupCode);
  await page.getByRole('button', { name: text['admin.twoFactorSetup.verify'] }).click();

  const list = page.getByRole('list', { name: text['admin.twoFactorSetup.codesTitle'] });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  const backupCodes = await list.getByRole('listitem').allInnerTexts();
  await page.getByRole('button', { name: text['admin.twoFactorSetup.done'] }).click();
  await expect(page.getByText(text['admin.profile.security.on'], { exact: true })).toBeVisible();

  // Second sign-in step with the app.
  await signInUntilSecondStep(page, text, email);
  await expectNoAccessibilityViolations(page, testInfo);
  // The setup code is refused a second time; the app shows another one within the window.
  await page
    .getByLabel(text['admin.auth.twoFactor.code'])
    .fill(generateUnusedTotpCode(secret, setupCode));
  await page.getByRole('checkbox', { name: text['admin.auth.twoFactor.trustDevice'] }).click();
  await page.getByRole('button', { name: text['admin.auth.twoFactor.submit'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  // And with a backup code, which then stops working.
  await submitBackupCode(page, text, email, backupCodes[0] ?? '', true);
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  await submitBackupCode(page, text, email, backupCodes[0] ?? '', false);
  await expect(page.getByRole('alert')).toContainText(text['admin.auth.error.invalidCode']);
});

test('keeps the admin closed between the password and the second step', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const email = await signInAsNewUser(page);
  const enable = await page.request.post(`${ADMIN_URL}/api/auth/two-factor/enable`, {
    headers: readClientHeaders(page),
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { password: TEST_PASSWORD },
  });
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get('secret') ?? '';
  await page.request.post(`${ADMIN_URL}/api/auth/two-factor/verify-totp`, {
    headers: readClientHeaders(page),
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { code: generateTotpCode(secret) },
  });
  await page.goto(`${ADMIN_URL}/`);
  await signInUntilSecondStep(page, text, email);
  await page.goto(`${ADMIN_URL}/orders`);
  await expect(page).toHaveURL(/\/sign-in/);
});
