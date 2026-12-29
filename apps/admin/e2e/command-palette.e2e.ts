// The command palette (Figma 82) against the real API (docs/tasks/P5-11-arabic-search.md): in
// a store with an order, ⌘K opens the palette with the owner's actions, the order's number
// finds it, the keyboard opens it, and the shopper's name finds her among the customers. In
// both languages, on a phone and a computer.
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT } from './session.ts';
import { openStoreWithOrder } from './shop-orders.ts';

test('an owner opens an order from the command palette', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, number } = await openStoreWithOrder(page);
  await page.goto(`${ADMIN_URL}/s/${storeId}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+K');
  const palette = page.getByRole('dialog', { name: text['admin.palette.title'] });
  await expect(palette).toBeVisible();
  const field = palette.getByRole('combobox');
  await expect(field).toBeFocused();
  await expect(
    palette.getByRole('option', { name: text['admin.palette.action.addProduct'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The shopper's name finds her among the customers, and her order.
  await field.fill('Rana');
  await expect(
    palette.getByRole('group', { name: text['admin.palette.group.customers'] }),
  ).toContainText('Rana');

  // The order's number finds it; the arrows reach it and Enter opens it.
  await field.fill(String(number));
  const order = palette.getByRole('option', { name: new RegExp(`#${String(number)}`, 'u') });
  await expect(order).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  while ((await order.getAttribute('aria-selected')) !== 'true') {
    await field.press('ArrowDown');
  }
  await field.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/s/${storeId}/orders/[0-9a-f-]{36}`, 'u'));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(String(number));
});
