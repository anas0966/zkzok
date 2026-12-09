/**
 * Roles & permissions across the matrix, against the real API (P1-05, screen 85): the owner
 * edits a template role (and the change persists), then creates a custom role.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { ADMIN_URL, signInAsNewUser } from './session.ts';

/** The admin's own texts, per language. */
const TEXT = { ar, en } as const;

/**
 * The accessible name of a matrix cell, whose parts the translator isolates.
 *
 * @param area - The area's name.
 * @param level - The column's name.
 * @returns A pattern matching "<area>: <level>".
 */
const cellName = (area: string, level: string): RegExp =>
  new RegExp(`^\\W?${area}\\W?: \\W?${level}\\W?$`, 'u');

test('the owner edits a template role and creates a custom one', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/team/roles`);
  await expect(page.getByRole('heading', { name: text['admin.roles.title'] })).toBeVisible();
  await expect(page.getByText(text['admin.roles.ownerNote'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Accountant: orders from view to edit, saved and still there after a reload.
  await page
    .getByRole('link', { name: new RegExp(text['admin.roles.template.accountant']) })
    .click();
  const ordersEdit = page.getByRole('radio', {
    name: cellName(text['admin.roles.area.orders'], text['admin.roles.column.edit']),
  });
  await ordersEdit.check();
  await page.getByRole('button', { name: text['admin.roles.save'] }).click();
  await expect(page.getByText(text['admin.roles.saved'], { exact: true })).toBeVisible();
  await page.reload();
  await expect(ordersEdit).toBeChecked();
  await expectNoAccessibilityViolations(page, testInfo);

  // A custom role.
  await page.getByRole('link', { name: text['admin.roles.newRole'] }).click();
  const name = `Ops ${randomUUID().slice(0, 4)}`;
  await page.getByLabel(text['admin.roles.name']).fill(name);
  await page
    .getByRole('radio', {
      name: cellName(text['admin.roles.area.marketing'], text['admin.roles.column.view']),
    })
    .check();
  await page.getByRole('button', { name: text['admin.roles.save'] }).click();
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
});
