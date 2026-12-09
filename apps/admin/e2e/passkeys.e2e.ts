/**
 * Passkeys in a real browser against the real API (P1-03, screens 50b and 84b): add one from
 * the profile, log out, sign in with it alone, then remove it. Uses Chromium's virtual
 * authenticator (DevTools protocol); other engines have none, and the server-side flow is
 * covered by the core tests with a software authenticator.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import sharedAr from '@zkzok/i18n/messages/ar.json' with { type: 'json' };
import sharedEn from '@zkzok/i18n/messages/en.json' with { type: 'json' };
import { ADMIN_URL, signInAsNewUser } from './session.ts';

/** The admin's own texts, per language. */
const TEXT = { ar, en } as const;

/** Shared product texts (e.g. the dialog's Close), per language. */
const shared = { ar: sharedAr, en: sharedEn } as const;

test('adds a passkey, signs in with it alone, and removes it', async ({
  page,
  browserName,
}, testInfo) => {
  test.skip(browserName !== 'chromium', 'Virtual authenticators exist only in Chromium.');
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];

  // A platform authenticator that verifies the user (like Touch ID) and keeps discoverable keys.
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/profile`);
  await page.getByRole('button', { name: text['admin.profile.security.managePasskeys'] }).click();
  const dialog = page.getByRole('dialog', { name: text['admin.passkeys.title'] });
  await expect(dialog.getByText(text['admin.passkeys.empty'])).toBeVisible();
  await dialog.getByRole('button', { name: text['admin.passkeys.add'] }).click();
  await expect(page.getByText(text['admin.passkeys.added.toast'], { exact: true })).toBeVisible();
  const list = dialog.getByRole('list', { name: text['admin.passkeys.title'] });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText(text['admin.passkeys.neverUsed']);
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: shared[locale]['common.close'] }).first().click();
  await expect(dialog).toBeHidden();

  // Log out, then sign in with the passkey: no email, no password.
  await page.getByRole('button', { name: text['admin.account.signOut'] }).click();
  await page.getByRole('button', { name: text['admin.auth.passkey.signIn'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  // The list now shows when it was used; removing it leaves none.
  await page.goto(`${ADMIN_URL}/profile`);
  await page.getByRole('button', { name: text['admin.profile.security.managePasskeys'] }).click();
  await expect(list).not.toContainText(text['admin.passkeys.neverUsed']);
  await list.getByRole('button').last().click();
  await expect(dialog.getByText(text['admin.passkeys.empty'])).toBeVisible();
});
