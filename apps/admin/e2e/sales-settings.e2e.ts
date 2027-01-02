// The payments (40) and checkout (41) screens against the real API
// (docs/tasks/P4-03-sales-settings.md, P4-03b): an owner turns cash on delivery on, enters
// bank details with an IBAN (refused when wrong, shown masked when saved), and saves the
// checkout choices; in both languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import { ADMIN_URL, TEXT, createPageGraphql, signInAsNewUser } from './session.ts';

test('an owner sets the payment methods and how shoppers check out', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  const storeId = await createFinishedStore(createPageGraphql(page));

  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/payments`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['sales.payments.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  const cod = page.getByRole('switch', { name: text['sales.payments.cod.title'] });
  await cod.click();
  await expect(cod).toBeChecked();

  await page.getByRole('switch', { name: text['sales.payments.bank.title'] }).click();
  const dialog = page.getByRole('dialog', { name: text['sales.payments.bank.dialog.title'] });
  await dialog.getByLabel(text['sales.payments.bank.bankName']).fill('Arab Bank');
  await dialog.getByLabel(text['sales.payments.bank.accountHolder']).fill('Urban Threads LLC');
  const iban = dialog.getByLabel(text['sales.payments.bank.iban'], { exact: true });
  await iban.fill('JO94 CBJO 0010 0000 0000 0131 0003 03');
  await dialog.getByRole('button', { name: text['sales.payments.bank.save'] }).click();
  await expect(dialog.getByText(text['sales.payments.bank.error.iban'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await iban.fill('JO94 CBJO 0010 0000 0000 0131 0003 02');
  await dialog.getByRole('button', { name: text['sales.payments.bank.save'] }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('•••• 0302')).toBeVisible();
  await expect(page.getByRole('switch', { name: text['sales.payments.bank.title'] })).toBeChecked();

  // After a reload, the IBAN is still only masked.
  await page.reload();
  await expect(page.getByText('•••• 0302')).toBeVisible();
  await expect(page.getByText(/0131/u)).toHaveCount(0);

  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/checkout`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['sales.checkout.title'] }),
  ).toBeVisible();
  await page
    .getByRole('radio', { name: new RegExp(text['sales.checkout.accounts.guest'], 'u') })
    .click();
  await page.getByRole('button', { name: text['common.save'] }).click();
  await expect(page.getByText(text['sales.checkout.saved']).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.reload();
  await expect(
    page.getByRole('radio', { name: new RegExp(text['sales.checkout.accounts.guest'], 'u') }),
  ).toBeChecked();
});
