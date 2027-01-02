/**
 * The account hub across the matrix, against the real API (P1-08, screens 07 and 08): the
 * owner sees both stores, archives one and restores it, opens a store from the switcher, and
 * reads the subscriptions.
 */
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  createPageGraphql,
  openAccountPage,
  signInAsNewUser,
  switchToStore,
} from './session.ts';

test('the owner archives and restores a store, switches stores and reads subscriptions', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await createFinishedStore(createPageGraphql(page));

  await page.goto(`${ADMIN_URL}/stores`);
  await expect(
    page.getByRole('heading', { name: text['admin.stores.title'], level: 1 }),
  ).toBeVisible();
  const cards = page.getByRole('listitem').filter({ has: page.getByRole('heading', { level: 2 }) });
  await expect(cards).toHaveCount(2);
  await expectNoAccessibilityViolations(page, testInfo);

  // Both stores are named "E2E Store"; the menu of the first card archives it.
  const actions = new RegExp(text['admin.stores.actions'].replace('{name}', '\\W*E2E Store\\W*'));
  await page.getByRole('button', { name: actions }).first().click();
  await page.getByRole('menuitem', { name: text['admin.stores.archive'] }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: text['admin.stores.archive'] })
    .click();
  await expect(cards).toHaveCount(1);
  const showArchived = text['admin.stores.showArchived'].split('(')[0]?.trim() ?? '';
  await page.getByRole('switch', { name: new RegExp(showArchived) }).click();
  await expect(cards).toHaveCount(2);
  const archivedCard = cards.filter({ hasText: text['admin.stores.status.archived'] });
  await archivedCard.getByRole('button', { name: actions }).click();
  await page.getByRole('menuitem', { name: text['admin.stores.restore'] }).click();
  await expect(archivedCard).toHaveCount(0);

  await switchToStore(page, text, 'E2E Store');
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  await openAccountPage(page, text, text['admin.nav.subscriptions']);
  await expect(
    page.getByRole('heading', { name: text['admin.subscriptions.title'] }),
  ).toBeVisible();
  await expect(page.getByRole('row', { name: /E2E Store/ })).toHaveCount(2);
  await expectNoAccessibilityViolations(page, testInfo);
});
