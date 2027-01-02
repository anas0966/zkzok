// The shipping screen (42) and zone editor (121) against the real API
// (docs/tasks/P4-03-sales-settings.md, P4-03c): an owner adds a zone with a standard rate, an
// express rate limited to one governorate and free shipping over an order value; a second zone
// over the same country is refused; cash on delivery is switched on for the zone; in both
// languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import {
  expectNoAccessibilityViolations,
  readTestMatrix,
  createFinishedStore,
} from '@zkzok/testing';
import { ADMIN_URL, TEXT, closeToasts, createPageGraphql, signInAsNewUser } from './session.ts';

test('an owner sets shipping zones and their rates', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  const storeId = await createFinishedStore(createPageGraphql(page));
  const jordan = locale === 'ar' ? 'الأردن' : 'Jordan';

  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/shipping`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['sales.shipping.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['sales.shipping.empty.title'])).toBeVisible();

  await page.getByRole('button', { name: text['sales.shipping.addZone'] }).click();
  const dialog = page.getByRole('dialog', { name: text['sales.shipping.dialog.newTitle'] });
  await dialog.getByLabel(text['sales.shipping.dialog.name']).fill(jordan);
  await dialog.getByRole('checkbox', { name: jordan, exact: true }).click();
  await dialog.getByLabel(text['sales.shipping.rate.price'], { exact: true }).fill('3');
  await dialog.getByLabel(text['sales.shipping.rate.minDays']).fill('2');
  await dialog.getByLabel(text['sales.shipping.rate.maxDays']).fill('3');
  await expectNoAccessibilityViolations(page, testInfo);

  // Express, Amman only.
  await dialog.getByRole('button', { name: text['sales.shipping.dialog.addRate'] }).click();
  await dialog.getByLabel(text['sales.shipping.rate.name']).fill('Express');
  await dialog.getByLabel(text['sales.shipping.rate.price'], { exact: true }).fill('7');
  await dialog
    .getByRole('checkbox', { name: locale === 'ar' ? 'محافظة العاصمة' : 'Amman', exact: true })
    .click();

  // Free shipping over 50.
  await dialog.getByRole('button', { name: text['sales.shipping.dialog.addRate'] }).click();
  await dialog.getByLabel(text['sales.shipping.rate.name']).fill('Free shipping');
  await dialog.getByLabel(text['sales.shipping.rate.price'], { exact: true }).fill('0');
  await dialog.getByRole('combobox', { name: text['sales.shipping.rate.condition'] }).click();
  await page.getByRole('option', { name: text['sales.shipping.rate.conditionPrice'] }).click();
  await dialog.getByLabel(text['sales.shipping.rate.minSubtotal']).fill('50');
  await dialog.getByRole('button', { name: text['sales.shipping.dialog.save'] }).click();
  await expect(dialog).toBeHidden();

  const zones = page.getByRole('table').first();
  await expect(zones.getByText(jordan, { exact: true })).toBeVisible();
  await expect(zones.getByText(text['sales.shipping.free'], { exact: true })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The same country again is refused on its field.
  await page.getByRole('button', { name: text['sales.shipping.addZone'] }).click();
  const again = page.getByRole('dialog', { name: text['sales.shipping.dialog.newTitle'] });
  await again.getByLabel(text['sales.shipping.dialog.name']).fill('Again');
  await again.getByRole('checkbox', { name: jordan, exact: true }).click();
  await again.getByLabel(text['sales.shipping.rate.price'], { exact: true }).fill('1');
  await again.getByRole('button', { name: text['sales.shipping.dialog.save'] }).click();
  await expect(again.getByText(text['sales.shipping.error.overlap'])).toBeVisible();
  await again.getByRole('button', { name: text['sales.shipping.dialog.cancel'] }).click();

  // Cash on delivery on for the zone, kept after a reload.
  await closeToasts(page);
  const cod = page.getByRole('switch', { name: new RegExp(jordan, 'u') });
  await cod.click();
  await expect(cod).toBeChecked();
  await page.reload();
  await expect(page.getByRole('switch', { name: new RegExp(jordan, 'u') })).toBeChecked();
});
