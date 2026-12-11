/**
 * Collections across the matrix, against the real API (P2-06, screens 64 and 65): an owner
 * creates an automated collection whose preview shows the matching product, and a manual one
 * picked by search; the list shows both with their counts, with no accessibility violations.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  isPhoneLayout,
  matchMessage,
  requestGraphqlAsPage,
  signInAsNewUser,
} from './session.ts';

test('an owner creates automated and manual collections', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/products/u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  for (const [title, tag] of [
    ['Linen Shirt', 'linen'],
    ['Wool Cap', 'winter'],
  ] as const) {
    await requestGraphqlAsPage(
      page,
      'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { id } }',
      { storeId, input: { title, tags: [tag], variants: [{ priceMinor: 25_000 }] } },
    );
  }

  // The section link leads from the products to the collections.
  await page
    .getByRole('navigation', { name: text['admin.catalogNav.label'] })
    .getByRole('link', { name: text['admin.catalogNav.collections'] })
    .click();
  await expect(
    page.getByRole('heading', { name: text['admin.collections.empty.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Automated: products tagged "linen".
  await page.getByRole('link', { name: text['admin.collections.create'] }).first().click();
  await page.getByLabel(text['admin.collectionEditor.title'], { exact: true }).fill('Linen');
  await page
    .getByLabel(matchMessage(text['admin.collectionEditor.condition.value'], { position: '1' }))
    .fill('linen');
  await expect(page.getByText('Linen Shirt')).toBeVisible();
  await expect(page.getByText('Wool Cap')).toHaveCount(0);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['common.save'] }).click();
  await expect(page.getByText(text['admin.collectionEditor.saved']).first()).toBeVisible();
  await expect(page).toHaveURL(/\/products\/collections\/[0-9a-f-]{36}$/u);

  // Manual: the cap, found by search.
  await page.goto(`${ADMIN_URL}/s/${storeId}/products/collections/new`);
  await page.getByLabel(text['admin.collectionEditor.title'], { exact: true }).fill('Picks');
  await page
    .getByRole('radio', { name: new RegExp(text['admin.collectionEditor.kind.manual'], 'u') })
    .click();
  await page
    .getByRole('searchbox', { name: text['admin.collectionEditor.products.search'] })
    .fill('wool');
  await page
    .getByRole('button', {
      name: matchMessage(text['admin.collectionEditor.products.add'], { name: 'Wool Cap' }),
    })
    .click();
  await page.getByRole('button', { name: text['common.save'] }).click();
  await expect(page.getByText(text['admin.collectionEditor.saved']).first()).toBeVisible();

  // The list shows both, each with one product.
  await page.goto(`${ADMIN_URL}/s/${storeId}/products/collections`);
  const list = isPhoneLayout(page)
    ? page.getByRole('list').filter({ hasText: 'Picks' })
    : page.getByRole('region', { name: text['admin.collections.title'] });
  await expect(list.getByText('Linen', { exact: true })).toBeVisible();
  await expect(list.getByText('Picks', { exact: true })).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  const saved = await requestGraphqlAsPage(
    page,
    'query ($storeId: ID!) { collections(storeId: $storeId) { title kind productCount } }',
    { storeId },
  );
  expect(saved['collections']).toEqual([
    { title: 'Picks', kind: 'manual', productCount: 1 },
    { title: 'Linen', kind: 'automated', productCount: 1 },
  ]);

  // On a phone the list stacks without scrolling sideways.
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
});
