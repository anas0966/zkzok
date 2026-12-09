/**
 * The team across the matrix, against the real API and Mailpit (P1-06, screens 09, 10, 55):
 * the owner invites someone with a role in their store, the invitee joins from the emailed
 * link with a new password, and the owner then removes them.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { ADMIN_URL, createTestEmail, signInAsNewUser, useOwnClientAddress } from './session.ts';

/** The admin's own texts, per language. */
const TEXT = { ar, en } as const;

/** The store `signInAsNewUser` creates. */
const STORE_NAME = 'E2E Store';

test('the owner invites a member, who joins from the email; the owner then removes them', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/team`);
  await expect(page.getByRole('heading', { name: text['admin.team.title'] })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Screen 10: invite with a role in the store.
  const invitee = createTestEmail();
  await page.getByRole('button', { name: text['admin.team.invite'] }).click();
  const dialog = page.getByRole('dialog', { name: text['admin.team.inviteTitle'] });
  await dialog.getByLabel(text['admin.team.email']).fill(invitee);
  await dialog.getByRole('checkbox', { name: new RegExp(STORE_NAME) }).click();
  await expect(dialog.getByRole('table')).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['admin.team.send'] }).click();
  await expect(dialog).toBeHidden();

  // Screen 171 → 55: the link from the email, in another browser.
  const message = await waitForEmail(invitee);
  const link = /http\S+\/invite\/[\w-]+/u.exec(message.text)?.[0] ?? '';
  expect(link.startsWith(`${ADMIN_URL}/invite/`)).toBe(true);
  const { locale: browserLocale, colorScheme } = testInfo.project.use;
  const other = await browser.newContext({
    ...(browserLocale ? { locale: browserLocale } : {}),
    ...(colorScheme ? { colorScheme } : {}),
  });
  const joiner = await other.newPage();
  await useOwnClientAddress(joiner);
  await joiner.goto(link);
  await expect(joiner.getByRole('listitem').filter({ hasText: STORE_NAME })).toBeVisible();
  await expectNoAccessibilityViolations(joiner, testInfo);
  await joiner.getByLabel(text['admin.invite.yourName']).fill('E2E Member');
  await joiner.getByLabel(text['admin.invite.createPassword']).fill('member pass 7');
  await joiner.getByRole('button', { name: text['admin.invite.accept'] }).click();
  await expect(joiner.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();
  await other.close();

  // Screen 09: the member is listed with their role, then removed.
  await page.reload();
  const row = page.getByRole('row', { name: new RegExp(invitee.replaceAll('.', '\\.')) });
  await expect(row).toContainText(STORE_NAME);
  await row.getByRole('button').click();
  await page.getByRole('menuitem', { name: text['admin.team.remove'] }).click();
  await page.getByRole('dialog').getByRole('button', { name: text['admin.team.remove'] }).click();
  await expect(row).toBeHidden();
});
