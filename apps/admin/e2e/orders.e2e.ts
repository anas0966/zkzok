// The orders screens (14, 17) against the real API (docs/tasks/P4-06-admin-orders.md,
// P4-06b): a store that sells receives a cash-on-delivery order and a bank-transfer order
// through the checkout's routes (as the storefront sends them); the owner finds them in the
// list by tab and search, opens one, confirms it by hand and writes a note, then marks the
// transfer received; the activity log records it. In both languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, createProductAsNewUser, matchMessage } from './session.ts';
import { findOrderLink, placeShopperOrder, prepareStoreSales } from './shop-orders.ts';

test('an owner finds orders, confirms one by hand and marks a transfer received', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ priceMinor: 49_000, trackQuantity: false }],
  });
  await prepareStoreSales(page, storeId);
  const cod = await placeShopperOrder(page, storeId, variantIds[0] ?? '', {
    firstName: 'Ahmad',
    paymentMethod: 'cod',
  });
  const transfer = await placeShopperOrder(page, storeId, variantIds[0] ?? '', {
    firstName: 'Rana',
    paymentMethod: 'bank_transfer',
  });

  // The list (14): both orders, the cash-on-delivery one to confirm.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await expect(page.getByRole('heading', { level: 1, name: text['orders.title'] })).toBeVisible();
  const codLink = findOrderLink(page, cod);
  await expect(codLink.first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('radio', {
      name: matchMessage(text['orders.tabCount'], {
        label: text['orders.tab.toConfirm'],
        count: '1',
      }),
    })
    .click();
  await expect(findOrderLink(page, transfer)).toHaveCount(0);
  await page
    .getByRole('radio', {
      name: matchMessage(text['orders.tabCount'], { label: text['orders.tab.all'], count: '2' }),
    })
    .click();
  await page.getByRole('searchbox', { name: text['orders.searchLabel'] }).fill('Rana');
  await expect(codLink).toHaveCount(0);

  // The cash-on-delivery order (17): confirmed by hand, with a note.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await codLink.first().click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: matchMessage(text['orders.number'], { number: String(cod) }),
    }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  const prompt = page.getByRole('dialog');
  await prompt.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  await expect(page.getByText(text['orders.toast.confirmed'], { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: text['orders.action.confirm'], exact: true }),
  ).toHaveCount(0);
  await page.getByLabel(text['orders.timeline.noteLabel']).fill('Called, confirmed');
  await page.getByRole('button', { name: text['orders.timeline.post'] }).click();
  await expect(page.getByText('Called, confirmed')).toBeVisible();

  // The transfer: marked received, so it is paid and confirmed.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders?tab=unpaid`);
  await findOrderLink(page, transfer).first().click();
  await page.getByRole('button', { name: text['orders.action.markPaid'] }).click();
  await expect(page.getByText(text['orders.toast.paid'], { exact: true })).toBeVisible();
  await expect(page.getByText(text['orders.payment.paid']).first()).toBeVisible();
});
