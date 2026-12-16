/**
 * A store's stock across the matrix, against the real API (P2-08, screens 16 and 15): an owner
 * adjusts a quantity on the inventory screen with a reason, finds it in the history, sees
 * the new stock in the products list, and finds the adjustment in the activity log (P2-11),
 * with no accessibility violations.
 */
import { expect, test } from '@playwright/test';
import { createTranslator, formatNumber } from '@zkzok/i18n';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  matchMessage,
  requestGraphqlAsPage,
  createProductAsNewUser,
} from './session.ts';

test('an owner adjusts stock and sees it in the history and the products list', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Canvas Sneakers',
    variants: [{ sku: 'CS-42', priceMinor: 65_000 }],
  });
  const variantId = variantIds[0];
  const shop = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: LocationInput!) { createStoreLocation(storeId: $storeId, input: $input) { locationId } }',
    { storeId, input: { name: 'Abdoun', kind: 'retail', country: 'JO' } },
  );
  const locationId = (shop['createStoreLocation'] as { locationId: string }[])[0]?.locationId;
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: InventoryAdjustmentInput!) { adjustInventory(storeId: $storeId, input: $input) { onHand } }',
    { storeId, input: { locationId, variantId, delta: 10, reason: 'received' } },
  );

  // Screen 16: the shop's card and its row; set 7 available, as damaged.
  await page.goto(`${ADMIN_URL}/s/${storeId}/inventory`);
  await expect(
    page.getByRole('heading', { name: text['admin.inventory.levels.title'], level: 1 }),
  ).toBeVisible();
  const adjust = page.getByRole('button', { name: /Canvas Sneakers/u });
  await expect(adjust).toContainText(formatNumber(locale, 10));
  await expectNoAccessibilityViolations(page, testInfo);
  await adjust.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(text['admin.inventory.adjust.newValue'], { exact: true }).fill('7');
  await dialog.getByRole('combobox', { name: text['admin.inventory.adjust.reason'] }).click();
  await page.getByRole('option', { name: text['admin.inventory.reasons.damaged'] }).click();
  await expectNoAccessibilityViolations(page, testInfo);
  await dialog.getByRole('button', { name: text['admin.inventory.adjust.save'] }).click();
  await expect(page.getByText(text['admin.inventory.adjust.saved']).first()).toBeVisible();
  await expect(adjust).toContainText(formatNumber(locale, 7));

  // The history: the damage (−3) after the delivery (+10).
  await page.getByRole('button', { name: text['admin.inventory.levels.history'] }).click();
  const history = page.getByRole('dialog');
  await expect(history.getByText(text['admin.inventory.reasons.damaged'])).toBeVisible();
  await expect(history.getByText(text['admin.inventory.reasons.received'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.keyboard.press('Escape');

  // Screen 15 (217 on phones): the products list shows the new stock, as a table row on a
  // computer and a list item on a phone.
  await page.goto(`${ADMIN_URL}/s/${storeId}/products`);
  await expect(
    page
      .locator('tr, li')
      .filter({ hasText: 'Canvas Sneakers', visible: true })
      .getByText(
        matchMessage(text['admin.products.stock.inStock'], { count: formatNumber(locale, 7) }),
      ),
  ).toBeVisible();

  // Screen 86 (P2-11): the adjustment is in the activity log, under the inventory type.
  await page.goto(`${ADMIN_URL}/activity`);
  await page.getByRole('combobox', { name: text['admin.activity.filter.type'] }).click();
  await page.getByRole('option', { name: text['admin.activity.type.inventory'] }).click();
  const translate = createTranslator(locale, text);
  await expect(
    page
      .getByText(
        translate('admin.activity.action.inventory.adjusted', {
          delta: formatNumber(locale, -3, { signDisplay: 'exceptZero' }),
          reason: 'damaged',
          onHand: 7,
        }),
      )
      .first(),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
});
