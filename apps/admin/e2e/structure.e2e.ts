/**
 * The admin's structure across the matrix (P1-09): `/` opens the current store under
 * `/s/<id>`, old section links land in it, and a store the person cannot see reads as
 * "not found".
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, signInAsNewUser } from './session.ts';

test('opens the current store, keeps old links working, and hides other stores', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);

  await page.goto(`${ADMIN_URL}/`);
  await expect(page).toHaveURL(/\/s\/[\da-f-]{36}$/u);
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[\da-f-]{36}\/products$/u);
  // The old link's redirect settles (its page shows) before the next address is opened:
  // WebKit and Firefox let a late redirect interrupt the next navigation.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.goto(`${ADMIN_URL}/s/${randomUUID()}/orders`);
  await expect(page.getByRole('heading', { name: text['admin.notFound.title'] })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
});
