// Fulfilment, returns and refunds against the real API (docs/tasks/P4-07-fulfillment-returns.md,
// P4-07c): a cash-on-delivery order for a stocked shirt is fulfilled from the store's shop with
// a tracking number (57), delivered (and so paid), then one shirt comes back: the return is
// created, approved, received back into the shop (60), refunded in cash (58) and closed, and the
// returns list shows it closed (59). In both languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import { formatNumber } from '@zkzok/i18n';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, createProductAsNewUser, matchMessage } from './session.ts';
import {
  createStockedLocation,
  findOrderLink,
  placeShopperOrder,
  prepareStoreSales,
} from './shop-orders.ts';

test('an owner fulfils an order, then receives a return and refunds it', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ sku: 'LS-M', priceMinor: 49_000 }],
  });
  const variantId = variantIds[0] ?? '';
  await createStockedLocation(page, storeId, variantId, 'Abdoun', 10);
  await prepareStoreSales(page, storeId);
  const number = await placeShopperOrder(page, storeId, variantId, {
    firstName: 'Ahmad',
    paymentMethod: 'cod',
  });

  // The order, confirmed by hand, then fulfilled from the shop (57).
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await findOrderLink(page, number).first().click();
  await page.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: text['orders.action.confirm'], exact: true })
    .click();
  await expect(page.getByText(text['orders.toast.confirmed'], { exact: true })).toBeVisible();
  await page.getByRole('link', { name: text['orders.action.fulfill'] }).click();
  await expect(page.getByRole('heading', { level: 1, name: text['fulfill.title'] })).toBeVisible();
  // Ten on hand at the shop, the number as the language writes it (the message is a plural).
  await expect(
    page.getByText(new RegExp(`^\\W*${formatNumber(locale, 10)}\\W*\\s`, 'u')),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByLabel(text['fulfill.carrier'], { exact: true }).fill('Aramex');
  await page.getByLabel(text['fulfill.trackingNumber'], { exact: true }).fill('AX123');
  await page.getByRole('button', { name: text['fulfill.submit'] }).click();
  await expect(page.getByText(text['fulfill.toast.done'], { exact: true })).toBeVisible();

  // Back on the order: its shipment, delivered, so the cash is collected.
  await expect(page.getByText('Aramex · AX123').first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['shipments.markDelivered'] }).click();
  await expect(page.getByText(text['shipments.toast.delivered'], { exact: true })).toBeVisible();
  await expect(page.getByText(text['orders.payment.paid']).first()).toBeVisible();

  // One shirt comes back: the return, from the order.
  await page.getByRole('button', { name: text['orders.action.return'] }).click();
  const asked = page.getByRole('dialog');
  await asked
    .getByRole('spinbutton', {
      name: matchMessage(text['returnDialog.quantityLabel'], { title: 'Linen Shirt' }),
    })
    .fill('1');
  await asked.getByLabel(text['returnDialog.reason'], { exact: true }).fill('Too big');
  await expectNoAccessibilityViolations(page, testInfo);
  await asked.getByRole('button', { name: text['returnDialog.submit'] }).click();
  await expect(
    page.getByText(matchMessage(text['returnDialog.toast'], { number: 'R-1001' }), {
      exact: true,
    }),
  ).toBeVisible();

  // The return (60): approved, received back into the shop, refunded in cash, closed.
  await page.getByRole('link', { name: 'R-1001' }).click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: matchMessage(text['return.title'], { number: 'R-1001' }),
    }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['return.approve'] }).click();
  await expect(page.getByText(text['return.toast.approved'], { exact: true })).toBeVisible();
  await page.getByRole('button', { name: text['return.receive'] }).click();
  const receipt = page.getByRole('dialog');
  await receipt
    .getByRole('radio', { name: matchMessage(text['return.restockTo'], { location: 'Abdoun' }) })
    .click();
  await receipt.getByRole('button', { name: text['return.receive'] }).click();
  await expect(page.getByText(text['return.toast.received'], { exact: true })).toBeVisible();
  await page.getByRole('button', { name: text['return.refund'], exact: true }).click();
  const refund = page.getByRole('dialog');
  await refund.getByRole('radio', { name: text['refund.method.cash'] }).click();
  await expectNoAccessibilityViolations(page, testInfo);
  // The amount is figured from the returned shirt; the message's text before it says enough.
  const readOpening = (message: string) => message.slice(0, message.indexOf('{'));
  await refund
    .getByRole('button', { name: new RegExp(`^${readOpening(text['refund.submit'])}`, 'u') })
    .click();
  await expect(
    page.getByText(new RegExp(`^${readOpening(text['refund.toast.done'])}`, 'u')).first(),
  ).toBeVisible();
  await page.getByRole('button', { name: text['return.close'] }).click();
  await expect(page.getByText(text['return.toast.closed'], { exact: true })).toBeVisible();

  // The returns list (59): closed.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders/returns?status=closed`);
  await expect(page.getByRole('heading', { level: 1, name: text['returns.title'] })).toBeVisible();
  await expect(page.getByText('R-1001')).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
});
