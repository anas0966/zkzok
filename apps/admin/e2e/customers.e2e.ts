// The customers screens (20, 21) against the real API (docs/tasks/P4-08-customers.md,
// P4-08b): a shopper's order makes them a customer; the owner finds them in the list by
// search, opens them from the list and from the order, writes a note and adds an address;
// then adds a customer by hand, and a phone already taken is refused. In both languages, on a
// phone and a computer.
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage } from './session.ts';
import { findOrderLink, openSellingStore, placeShopperOrder } from './shop-orders.ts';

test('an order makes a customer, whom the owner finds, notes and gives an address', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openSellingStore(page);
  const number = await placeShopperOrder(page, storeId, variantId, {
    firstName: 'Rana',
    paymentMethod: 'cod',
  });

  // The list (20): the order's customer, found by name.
  await page.goto(`${ADMIN_URL}/s/${storeId}/customers`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['customers.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('searchbox', { name: text['customers.searchLabel'] }).fill('Rana');
  const customer = page.getByRole('link', { name: /Rana Saleh/u }).first();
  await expect(customer).toBeVisible();

  // The customer (21): their order, a note and an address in Irbid.
  await customer.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rana Saleh' })).toBeVisible();
  await expect(findOrderLink(page, number).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByLabel(text['customer.noteLabel']).fill('Prefers WhatsApp');
  await page.getByRole('button', { name: text['customer.notePost'] }).click();
  await expect(page.getByText(text['customer.toast.noted'], { exact: true })).toBeVisible();
  await expect(page.getByText('Prefers WhatsApp')).toBeVisible();
  await page.getByRole('button', { name: text['customer.addressAdd'] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: text['addressDialog.region'] }).click();
  await page.getByRole('option').nth(1).click();
  await dialog.getByLabel(text['addressDialog.city'], { exact: true }).fill('Irbid');
  await dialog.getByLabel(text['addressDialog.address1'], { exact: true }).fill('University St 4');
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['addressDialog.save'] }).click();
  await expect(page.getByText(text['customer.toast.addressSaved'], { exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: matchMessage(text['customer.addresses'], { count: '2' }),
    }),
  ).toBeVisible();

  // From the order, its name opens the same customer.
  await findOrderLink(page, number).first().click();
  await page.getByRole('link', { name: /Rana Saleh/u }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rana Saleh' })).toBeVisible();

  // A customer added by hand; the same phone again is refused.
  await page.goto(`${ADMIN_URL}/s/${storeId}/customers`);
  const phone = `+96277${String(Date.now()).slice(-7)}`;
  for (const attempt of [0, 1]) {
    await page.getByRole('button', { name: text['customers.add'] }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel(text['customerDialog.firstName'], { exact: true }).fill('Hani');
    await form.getByLabel(text['customerDialog.phone'], { exact: true }).fill(phone);
    await form.getByRole('button', { name: text['customerDialog.save'] }).click();
    if (attempt === 0) {
      await expect(page.getByText(text['customer.toast.created'], { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { level: 1, name: 'Hani' })).toBeVisible();
      await page.goto(`${ADMIN_URL}/s/${storeId}/customers`);
    } else {
      await expect(form.getByText(text['customerDialog.error.phone'])).toBeVisible();
    }
  }
});
