// The notifications screen (47) against the real API and worker
// (docs/tasks/P4-09-order-notifications.md, P4-09b): the owner writes the order
// confirmation's English subject with variables, sees it in the preview, saves it, and the
// next order's email arrives with it; a channel and the owner's own alert switch at once. In
// both languages, on a phone and a computer.
import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage } from './session.ts';
import { openSellingStore, placeShopperOrder } from './shop-orders.ts';

test('the owner writes an order email’s subject, and the next order’s email carries it', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantId } = await openSellingStore(page);
  await page.goto(`${ADMIN_URL}/s/${storeId}/settings/notifications`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['notifications.title'] }),
  ).toBeVisible();
  await expect(page.getByText(text['notifications.alwaysOn']).first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // A channel switches at once.
  const cancelledWhatsapp = page.getByRole('switch', {
    name: matchMessage(text['notifications.channelLabel'], {
      channel: text['notifications.column.whatsapp'],
      message: text['notifications.message.orderCancelled'],
    }),
  });
  await cancelledWhatsapp.click();
  await expect(page.getByText(text['notifications.toast.saved'], { exact: true })).toBeVisible();
  await expect(cancelledWhatsapp).toBeChecked();

  // The order confirmation's English subject, previewed, then saved.
  await page
    .getByRole('button', { name: new RegExp(`^${text['notifications.edit']}`, 'u') })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'English' }).click();
  await dialog
    .getByLabel(text['notifications.dialog.subject'], { exact: true })
    .fill('Thanks {customer_name}, order {order_number} is in');
  await expect(dialog.getByText(/Thanks Ahmad, order 1042 is in/u)).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['notifications.dialog.save'] }).click();
  await expect(page.getByText(text['notifications.toast.saved'], { exact: true })).toBeVisible();

  // The owner's own alert.
  const newOrder = page.getByRole('switch', {
    name: `${text['notifications.alert.newOrder']} · ${text['notifications.staff.byEmail']}`,
  });
  await newOrder.click();
  await expect(
    page.getByText(text['notifications.toast.alertSaved'], { exact: true }),
  ).toBeVisible();
  await expect(newOrder).not.toBeChecked();

  // The next order (in English, by transfer) gets the subject written.
  const email = `buyer-${String(randomInt(1e9))}@example.com`;
  const number = await placeShopperOrder(page, storeId, variantId, {
    firstName: 'Rana',
    paymentMethod: 'bank_transfer',
    email,
  });
  const message = await waitForEmail(email, { timeoutMs: 30_000 });
  expect(message.subject).toBe(`Thanks Rana, order ${String(number)} is in`);
  expect(message.html).toMatch(/\/orders\/[\w-]{43}/u);
});
