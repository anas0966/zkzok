// The taxes screen (43) against the real API (docs/tasks/P4-03-sales-settings.md, P4-03d): an
// owner adds a tax region that collects and one waiting for its registration, a second region
// for the same country cannot be added, and the calculation is saved; in both languages, on a
// phone and a computer.
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import { ADMIN_URL, TEXT, closeToasts, createPageGraphql, signInAsNewUser } from './session.ts';

test('an owner sets the store’s tax regions and calculation', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  await signInAsNewUser(page);
  const storeId = await createFinishedStore(createPageGraphql(page));

  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/taxes`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['sales.taxes.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['sales.taxes.empty.title'])).toBeVisible();

  /**
   * Adds a tax region through the dialog.
   *
   * @param country - The country code.
   * @param taxName - The tax's name.
   * @param rate - The rate as typed.
   * @param registration - The registration number, if any.
   */
  const addTaxRegion = async (
    country: string,
    taxName: string,
    rate: string,
    registration = '',
  ) => {
    await page.getByRole('button', { name: text['sales.taxes.addRegion'] }).click();
    const dialog = page.getByRole('dialog', { name: text['sales.taxes.dialog.newTitle'] });
    await dialog.getByRole('combobox', { name: text['sales.taxes.dialog.country'] }).click();
    await page.getByRole('option', { name: names.of(country) ?? country, exact: true }).click();
    await dialog.getByLabel(text['sales.taxes.dialog.taxName']).fill(taxName);
    await dialog.getByLabel(text['sales.taxes.dialog.rate']).fill(rate);
    if (registration) {
      await dialog.getByLabel(text['sales.taxes.dialog.registration']).fill(registration);
    }
    await expectNoAccessibilityViolations(page, testInfo);
    await dialog.getByRole('button', { name: text['sales.taxes.dialog.save'] }).click();
    await expect(dialog).toBeHidden();
  };

  await addTaxRegion('JO', 'GST', '16', 'JO 1234 5678');
  await addTaxRegion('SA', 'VAT', '15');
  const table = page.getByRole('table');
  await expect(table.getByText(text['sales.taxes.status.collecting'])).toBeVisible();
  await expect(table.getByText(text['sales.taxes.status.needsRegistration'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Jordan and Saudi Arabia are no longer offered for a new region.
  await page.getByRole('button', { name: text['sales.taxes.addRegion'] }).click();
  const dialog = page.getByRole('dialog', { name: text['sales.taxes.dialog.newTitle'] });
  await dialog.getByRole('combobox', { name: text['sales.taxes.dialog.country'] }).click();
  await expect(page.getByRole('option', { name: names.of('JO') ?? 'JO', exact: true })).toHaveCount(
    0,
  );
  await page.keyboard.press('Escape');
  await dialog.getByRole('button', { name: text['sales.taxes.dialog.cancel'] }).click();

  // The calculation saves at once, and stays after a reload.
  await closeToasts(page);
  const shipping = page.getByRole('checkbox', {
    name: text['sales.taxes.calculation.chargeTaxOnShipping'],
  });
  await shipping.click();
  await expect(shipping).not.toBeChecked();
  await expect(page.getByText(text['sales.taxes.calculation.saved']).first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('checkbox', { name: text['sales.taxes.calculation.chargeTaxOnShipping'] }),
  ).not.toBeChecked();
});
