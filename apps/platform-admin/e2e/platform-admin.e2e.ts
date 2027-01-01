/**
 * The platform admin in a real browser against the real API (P5-04, ADR-0029): a password
 * session never opens it, not even a staff member's; a staff member signs in with a passkey
 * alone, finds a merchant waiting for review, opens a document's five-minute link, approves
 * every document, verifies the store, and finds each step in the platform's log. Uses
 * Chromium's virtual authenticator.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addVirtualPasskeyAuthenticator,
  expectNoAccessibilityViolations,
  readTestMatrix,
  waitForEmail,
} from '@zkzok/testing';
import { randomInt, randomUUID } from 'node:crypto';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { addStaffForTest, createSubmittedMerchant } from './platform-seed.ts';

/** Where the platform admin is served: `localhost`, the passkeys' relying party. */
const PLATFORM_URL = 'http://localhost:4340';

/** The platform admin's texts, per language. */
const TEXT = { ar, en } as const;

/**
 * Signs a new person up and confirms their email through the platform admin's `/api`, from
 * their own client address; the page's browser context then holds a password session.
 *
 * @param page - The test page.
 * @returns Their email.
 * @throws Error when a step is refused.
 */
async function signUpWithPassword(page: Page): Promise<string> {
  const address = `198.19.${String(randomInt(0, 255))}.${String(randomInt(1, 255))}`;
  await page
    .context()
    .route(`${PLATFORM_URL}/**`, (route) =>
      route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': address } }),
    );
  const headers = { origin: PLATFORM_URL, 'x-forwarded-for': address };
  const email = `e2e-${randomUUID()}@e2e.test`;
  const signUp = await page.request.post(`${PLATFORM_URL}/api/auth/sign-up/email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { name: 'Samer Platform', email, password: 'e2e password 1' },
  });
  if (!signUp.ok()) throw new Error(`sign-up answered ${String(signUp.status())}`);
  const otp = /\b(\d{6})\b/u.exec((await waitForEmail(email)).text)?.[1] ?? '';
  const verified = await page.request.post(`${PLATFORM_URL}/api/auth/email-otp/verify-email`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { email, otp },
  });
  if (!verified.ok()) throw new Error(`verify answered ${String(verified.status())}`);
  return email;
}

/**
 * Adds a passkey for the signed-in person on the page's virtual authenticator, from the
 * platform admin's origin.
 *
 * @param page - The test page, on the platform admin.
 * @returns The registration's HTTP status.
 */
async function registerPasskeyInPage(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const options = (await (
      await fetch('/api/auth/passkey/generate-register-options', { credentials: 'same-origin' })
    ).json()) as PublicKeyCredentialCreationOptionsJSON;
    const credential = await navigator.credentials.create({
      publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
    });
    if (!(credential instanceof PublicKeyCredential)) return 0;
    const answer = await fetch('/api/auth/passkey/verify-registration', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ response: credential.toJSON(), name: 'Work laptop' }),
    });
    return answer.status;
  });
}

test('a staff member signs in with a passkey alone and verifies a merchant', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'Virtual authenticators exist only in Chromium.');
  test.setTimeout(120_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await addVirtualPasskeyAuthenticator(page);
  const merchant = await createSubmittedMerchant();
  const email = await signUpWithPassword(page);
  const signInButton = page.getByRole('button', { name: text['platform.signIn.button'] });

  // A password session does not open the platform admin, even once the person is staff.
  await page.goto(`${PLATFORM_URL}/merchants`);
  await expect(signInButton).toBeVisible();
  expect(await registerPasskeyInPage(page)).toBe(200);
  await addStaffForTest(email, 'ops');
  await page.goto(`${PLATFORM_URL}/merchants`);
  await expect(signInButton).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The passkey alone opens it.
  await signInButton.click();
  await expect(page.getByRole('heading', { name: text['platform.merchants.title'] })).toBeVisible();
  await page.getByRole('tab', { name: text['platform.merchants.tab.verification'] }).click();
  await page
    .getByRole('searchbox', { name: text['platform.merchants.search'] })
    .fill(merchant.subdomain);
  await page.getByRole('link', { name: merchant.storeName }).click();
  await page.getByRole('link', { name: text['platform.merchant.review'] }).click();
  await expect(page.getByRole('heading', { name: merchant.storeName })).toBeVisible();

  // The review: start it, open a document's link, approve every document, verify.
  await page.getByRole('button', { name: text['platform.review.decision.start'] }).click();
  const kinds = [
    'platform.review.document.commercialRegistration',
    'platform.review.document.addressProof',
    'platform.review.document.articles',
    'platform.review.document.bankLetter',
  ] as const;
  // The new tab goes to the signed link (headless Chromium downloads the PDF it serves).
  const linkRequest = page
    .context()
    .waitForEvent('request', (request) => request.url().includes('X-Amz-Expires=300'));
  await page
    .getByRole('button', {
      name: `${text['platform.review.documents.view']} · ${text[kinds[0]]}`,
    })
    .click();
  const link = (await linkRequest).url();
  const document = await page.request.get(link);
  expect(document.ok()).toBe(true);
  expect((await document.body()).subarray(0, 5).toString()).toBe('%PDF-');
  // Without its signature the document is private.
  expect((await page.request.get(link.split('?')[0] ?? '')).ok()).toBe(false);
  await expectNoAccessibilityViolations(page, testInfo);
  const verify = page.getByRole('button', { name: text['platform.review.decision.approve'] });
  await expect(verify).toBeDisabled();
  for (const kind of kinds) {
    const approve = page.getByRole('button', {
      name: `${text['platform.review.documents.approve']} · ${text[kind]}`,
    });
    await approve.click();
    await expect(approve).toBeHidden();
  }
  await verify.click();
  await expect(page.getByRole('heading', { name: merchant.storeName })).toContainText(
    text['platform.verification.verified'],
  );

  // Each step is in the platform's log, with the staff member's name.
  await page.getByRole('link', { name: text['platform.nav.audit'] }).click();
  await page
    .getByRole('searchbox', { name: text['platform.audit.search'] })
    .fill(merchant.storeName);
  const log = page.getByRole('table');
  await expect(log.getByRole('row')).toHaveCount(1 + 7);
  await expect(log).toContainText(text['platform.audit.action.verification.approved']);
  await expect(log).toContainText(text['platform.audit.action.verification.documentViewed']);
  await expect(log).toContainText('Samer Platform');
  await expectNoAccessibilityViolations(page, testInfo);

  // Plans & billing (P5-12): the plans (130) and the failed payments (131), read only here:
  // other tests bill at these prices.
  await page.getByRole('link', { name: text['platform.nav.billing'] }).click();
  await expect(page.getByRole('heading', { name: text['platform.plans.title'] })).toBeVisible();
  await expect(page.getByRole('button', { name: /Pro|الاحترافية/u }).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('link', { name: text['platform.billing.tab.dunning'] }).click();
  await expect(page.getByRole('heading', { name: text['platform.dunning.title'] })).toBeVisible();
  await expect(page.getByText(text['platform.dunning.schedule'])).toBeVisible();
  await expect(page.getByText(text['platform.dunning.mrr'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Signing out closes it.
  await page.getByRole('button', { name: text['platform.nav.signOut'] }).click();
  await expect(signInButton).toBeVisible();
});
