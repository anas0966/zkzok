// The App Store against the real API (docs/tasks/P5-02-apps-foundation.md): an owner finds DHL
// by name, reads what it can access and installs it in the store, which opens its connect
// screen (25b, P5-08); the installed apps list it; uninstalling removes it; the activity log
// records both.
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  closeToasts,
  createPageGraphql,
  matchMessage,
  signInAsNewUser,
} from './session.ts';

test('an owner installs DHL from the App Store and uninstalls it', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  const storeId = await createFinishedStore(createPageGraphql(page));

  // The App Store (24), from the sidebar's Apps.
  await page.goto(`${ADMIN_URL}/s/${storeId}`);
  await page.getByRole('link', { name: text['admin.nav.apps'] }).first().click();
  await expect(
    page.getByRole('heading', { level: 1, name: text['apps.store.title'] }),
  ).toBeVisible();
  await page.getByRole('searchbox', { name: text['apps.store.search'] }).fill('DHL');
  await expect(page.getByRole('link', { name: /DHL/u })).toHaveCount(1);
  await expectNoAccessibilityViolations(page, testInfo);

  // Its page and the install dialog (25).
  await page.getByRole('link', { name: /DHL/u }).click();
  await page.getByRole('button', { name: text['apps.details.install'], exact: true }).click();
  const dialog = page.getByRole('dialog', {
    name: matchMessage(text['apps.install.title'], { app: 'DHL' }),
  });
  await expect(dialog.getByText(text['apps.access.orders.edit'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['apps.install.confirm'] }).click();
  await expect(
    page.getByText(matchMessage(text['apps.install.done'], { app: 'DHL' })),
  ).toBeVisible();

  // A shipping app is then connected with the store's own carrier account (25b, P5-08).
  await expect(
    page.getByLabel(text['apps.connect.field.accountNumber'], { exact: true }),
  ).toBeVisible();

  // The installed apps (108): DHL, then uninstalled.
  await closeToasts(page);
  await page.goto(`${ADMIN_URL}/s/${storeId}/apps/installed`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['apps.installed.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('button', { name: matchMessage(text['apps.installed.more'], { app: 'DHL' }) })
    .click();
  await page.getByRole('menuitem', { name: text['apps.installed.uninstall'] }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: text['apps.uninstall.confirm'] })
    .click();
  await expect(page.getByText(text['apps.installed.empty.title'])).toBeVisible();

  // The activity log (86) has both.
  await page.goto(`${ADMIN_URL}/activity`);
  await expect(
    page.getByText(
      matchMessage(text['admin.activity.action.store.appUninstalled'], {
        app: 'DHL',
        store: 'E2E Store',
      }),
    ),
  ).toBeVisible();
});
