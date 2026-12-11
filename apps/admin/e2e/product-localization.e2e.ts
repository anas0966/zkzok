/**
 * The product editor's translation and prices-by-market tabs across the matrix, against the
 * real API (P2-05, screens 18b and 18c): an owner translates a product into the store's other
 * language and sets fixed prices for its second market, with no accessibility violations.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, matchMessage, requestGraphqlAsPage, signInAsNewUser } from './session.ts';

test('an owner translates a product and sets its prices in another market', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await signInAsNewUser(page);
  await page.goto(`${ADMIN_URL}/products`);
  await expect(page).toHaveURL(/\/s\/[0-9a-f-]{36}\/products/u);
  const storeId = /\/s\/([0-9a-f-]{36})\//u.exec(page.url())?.[1] ?? '';
  const created = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: ProductInput!) { createProduct(storeId: $storeId, input: $input) { id } }',
    {
      storeId,
      input: {
        title: 'قميص كتان',
        options: [{ name: 'المقاس', values: ['M', 'L'] }],
        variants: [
          { optionValues: ['M'], priceMinor: 49_000 },
          { optionValues: ['L'], priceMinor: 55_000 },
        ],
      },
    },
  );
  const { id } = created['createProduct'] as { id: string };
  await page.goto(`${ADMIN_URL}/s/${storeId}/products/${id}`);

  // Translations: English beside the Arabic default.
  await page
    .getByRole('tab', {
      name: matchMessage(text['admin.productEditor.tab.translationsProgress'], {
        code: 'EN',
        percent: '0',
      }),
    })
    .click();
  const translations = page.getByRole('tabpanel');
  await translations
    .getByLabel(text['admin.productEditor.translation.title'], { exact: true })
    .fill('Linen shirt');
  await translations
    .getByLabel(
      matchMessage(text['admin.productEditor.translation.value'], { option: 'المقاس', value: 'M' }),
    )
    .fill('Medium');
  await expectNoAccessibilityViolations(page, testInfo);
  await translations
    .getByRole('button', { name: text['admin.productEditor.translation.save'] })
    .click();
  await expect(page.getByText(text['admin.productEditor.translation.saved']).first()).toBeVisible();

  // Prices by market: Saudi Arabia gets fixed prices in riyals.
  await page.getByRole('tab', { name: text['admin.productEditor.tab.markets'] }).click();
  const markets = page.getByRole('tabpanel').filter({ visible: true });
  await expect(markets.getByText(text['admin.productEditor.markets.primary'])).toBeVisible();
  await markets.getByRole('switch', { name: text['admin.productEditor.markets.fixed'] }).click();
  const prices = markets.getByLabel(
    matchMessage(text['admin.productEditor.markets.price'], { currency: 'SAR' }),
  );
  await prices.nth(0).fill('95');
  await prices.nth(1).fill('99.50');
  await expectNoAccessibilityViolations(page, testInfo);
  await markets.getByRole('button', { name: text['admin.productEditor.markets.save'] }).click();
  await expect(page.getByText(text['admin.productEditor.markets.saved']).first()).toBeVisible();

  // On a phone both tabs stack into one column, without scrolling sideways.
  await page.setViewportSize({ width: 375, height: 812 });
  for (const tab of [/^Translations|^الترجمات/u, text['admin.productEditor.tab.markets']]) {
    await page.getByRole('tab', { name: tab }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true);
  }

  // Both are saved on the server.
  const saved = await requestGraphqlAsPage(
    page,
    `query ($storeId: ID!, $id: ID!) { product(storeId: $storeId, id: $id) {
      translations { locale title } marketPrices { market currency priceMinor } } }`,
    { storeId, id },
  );
  expect(saved['product']).toEqual({
    translations: [{ locale: 'en', title: 'Linen shirt' }],
    marketPrices: [
      { market: 'SA', currency: 'SAR', priceMinor: 9_500 },
      { market: 'SA', currency: 'SAR', priceMinor: 9_950 },
    ],
  });
});
