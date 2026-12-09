/**
 * The store setup wizard across the matrix, against the real API (P1-04, screens 03–06):
 * a new person goes through the four steps, and an unfinished setup resumes.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { ADMIN_URL, signInAsNewUser } from './session.ts';

/** The admin's own texts, per language. */
const TEXT = { ar, en } as const;

test('a new person sets up a store in four steps', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page, { withStore: false });
  await page.goto(`${ADMIN_URL}/`);

  // 03 · details
  await expect(
    page.getByRole('heading', { name: text['admin.setup.details.title'] }),
  ).toBeVisible();
  await expectDocumentDirection(page, testInfo);
  const subdomain = `wizard-${randomUUID().slice(0, 8)}`;
  await page.getByLabel(text['admin.setup.details.name']).fill('Urban Threads');
  await page.getByLabel(text['admin.setup.details.address']).fill(subdomain);
  await expect(page.getByText(text['admin.setup.details.addressFree'])).toBeVisible();
  // The card is what people click; its radio input is visually hidden.
  await page.locator('label', { hasText: text['admin.setup.industry.fashion'] }).click();
  await expect(
    page.getByRole('radio', { name: text['admin.setup.industry.fashion'] }),
  ).toBeChecked();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.setup.continue'] }).click();

  // 04 · markets: the country's currency is suggested.
  await expect(
    page.getByRole('heading', { name: text['admin.setup.markets.title'] }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'JOD' })).toHaveAttribute('aria-pressed', 'true');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['admin.setup.continue'] }).click();

  // 05 · plan
  await expect(page.getByText(text['admin.setup.step'].replace('{step}', '3'))).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: new RegExp(text['admin.setup.plan.yearly']) }).click();
  await page.getByRole('button', { name: text['admin.setup.continue'] }).click();

  // 06 · ready
  await expect(page.getByText(`${subdomain}.zkzok.com`)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('link', { name: text['admin.setup.ready.goToAdmin'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();
});

test('an unfinished setup resumes at its step', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page, { withStore: false });
  await page.goto(`${ADMIN_URL}/setup`);
  await page.getByLabel(text['admin.setup.details.name']).fill('Resume Shop');
  await page
    .getByLabel(text['admin.setup.details.address'])
    .fill(`resume-${randomUUID().slice(0, 8)}`);
  // The card is what people click; its radio input is visually hidden.
  await page.locator('label', { hasText: text['admin.setup.industry.food'] }).click();
  await expect(page.getByRole('radio', { name: text['admin.setup.industry.food'] })).toBeChecked();
  await page.getByRole('button', { name: text['admin.setup.continue'] }).click();
  await expect(
    page.getByRole('heading', { name: text['admin.setup.markets.title'] }),
  ).toBeVisible();

  await page.getByRole('button', { name: text['admin.setup.saveExit'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();
  await page.getByRole('link', { name: text['admin.home.continueSetupAction'] }).click();
  await expect(
    page.getByRole('heading', {
      name: text['admin.setup.plan.title'].split('{name}')[0]?.trim() ?? '',
    }),
  ).toBeVisible();
});
