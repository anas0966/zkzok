/**
 * The activity log across the matrix, against the real API (P1-07, screen 86): what the
 * owner does is recorded in the same transaction and shows in the log, which filters by type.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, signInAsNewUser } from './session.ts';

test('the owner’s changes appear in the activity log, filtered by type', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);

  // A change to record: a custom role.
  const roleName = `Audit ${randomUUID().slice(0, 4)}`;
  await page.goto(`${ADMIN_URL}/team/roles/new`);
  await page.getByLabel(text['admin.roles.name']).fill(roleName);
  await page.getByRole('button', { name: text['admin.roles.save'] }).click();
  await expect(page.getByText(text['admin.roles.saved'], { exact: true })).toBeVisible();

  await page.goto(`${ADMIN_URL}/team`);
  await page.getByRole('link', { name: text['admin.team.tab.activity'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.activity.title'] })).toBeVisible();
  const roleRow = page.getByRole('row', { name: new RegExp(roleName) });
  await expect(roleRow).toBeVisible();
  await expect(page.getByRole('row', { name: /E2E Store/ }).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  await page.getByRole('combobox', { name: text['admin.activity.filter.type'] }).click();
  await page.getByRole('option', { name: text['admin.activity.type.role'] }).click();
  await expect(roleRow).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2);
});
