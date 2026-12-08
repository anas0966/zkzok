/**
 * Authenticator-app two-factor across the matrix, against the real API (P1-03): set up from
 * the profile with a real TOTP code, log out, log back in with an app code, then with a
 * backup code.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, generateTotpCode, readTestMatrix } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { ADMIN_URL, TEST_PASSWORD, signInAsNewUser } from './session.ts';

/** The admin's own texts, per language. */
const TEXT = { ar, en } as const;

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
  await page.getByRole('button', { name: text['admin.account.signOut'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.auth.signIn.title'] })).toBeVisible();
  await page.getByLabel(text['admin.auth.email']).fill(email);
  await page.getByLabel(text['admin.auth.password'], { exact: true }).fill(TEST_PASSWORD);
  await page.getByRole('button', { name: text['admin.auth.signIn.submit'] }).click();
  await expect(
    page.getByRole('heading', { name: text['admin.auth.twoFactor.title'] }),
  ).toBeVisible();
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
  await page.getByLabel(text['admin.twoFactorSetup.codeLabel']).fill(generateTotpCode(secret));
  await page.getByRole('button', { name: text['admin.twoFactorSetup.verify'] }).click();

  const list = page.getByRole('list', { name: text['admin.twoFactorSetup.codesTitle'] });
  await expect(list.getByRole('listitem')).toHaveCount(10);
  const backupCodes = await list.getByRole('listitem').allInnerTexts();
  await page.getByRole('button', { name: text['admin.twoFactorSetup.done'] }).click();
  await expect(page.getByText(text['admin.profile.security.on'], { exact: true })).toBeVisible();

  // Second sign-in step with the app.
  await signInUntilSecondStep(page, text, email);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByLabel(text['admin.auth.twoFactor.code']).fill(generateTotpCode(secret));
  await page.getByRole('checkbox', { name: text['admin.auth.twoFactor.trustDevice'] }).click();
  await page.getByRole('button', { name: text['admin.auth.twoFactor.submit'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  // And with a backup code, which then stops working.
  await signInUntilSecondStep(page, text, email);
  await page.getByRole('button', { name: text['admin.auth.twoFactor.useBackup'] }).click();
  await page.getByLabel(text['admin.auth.twoFactor.backupCode']).fill(backupCodes[0] ?? '');
  await page.getByRole('checkbox', { name: text['admin.auth.twoFactor.trustDevice'] }).click();
  await page.getByRole('button', { name: text['admin.auth.twoFactor.submit'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  await signInUntilSecondStep(page, text, email);
  await page.getByRole('button', { name: text['admin.auth.twoFactor.useBackup'] }).click();
  await page.getByLabel(text['admin.auth.twoFactor.backupCode']).fill(backupCodes[0] ?? '');
  await page.getByRole('button', { name: text['admin.auth.twoFactor.submit'] }).click();
  await expect(page.getByRole('alert')).toContainText(text['admin.auth.error.invalidCode']);
});

test('keeps the admin closed between the password and the second step', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const email = await signInAsNewUser(page);
  const enable = await page.request.post(`${ADMIN_URL}/api/auth/two-factor/enable`, {
    headers: { origin: ADMIN_URL },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { password: TEST_PASSWORD },
  });
  const { totpURI } = (await enable.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get('secret') ?? '';
  await page.request.post(`${ADMIN_URL}/api/auth/two-factor/verify-totp`, {
    headers: { origin: ADMIN_URL },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { code: generateTotpCode(secret) },
  });
  await page.goto(`${ADMIN_URL}/`);
  await signInUntilSecondStep(page, text, email);
  await page.goto(`${ADMIN_URL}/orders`);
  await expect(page).toHaveURL(/\/sign-in/);
});
