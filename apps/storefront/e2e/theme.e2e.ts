/**
 * The default theme on a real store (P3-04a): the Worker on workerd, the platform API and the
 * database, across the matrix. A shopper browses home → collection → product → search → a
 * missing page, in the project's language, with the page policy kept and axe passing.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
  collectPolicyViolations,
} from '@zkzok/testing';
import { seedStore, type SeededStore } from './seed-store.ts';

/** Where `wrangler dev` serves the storefront. */
const WORKER = 'http://127.0.0.1:4330';

let store: SeededStore;

test.beforeAll(async () => {
  store = await seedStore();
});

/**
 * Opens the store's pages in the browser: every request to its host goes to the local Worker
 * with that host, as a DNS record would send it (no browser needs to resolve `*.localhost`).
 * Content-Security-Policy violations are collected from the first script.
 *
 * @param page - The test page.
 * @returns The violations so far.
 */
async function openStore(page: Page): Promise<() => Promise<string[]>> {
  await page.route(`http://${store.host}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: `${WORKER}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), host: store.host },
    });
    await route.fulfill({ response });
  });
  return collectPolicyViolations(page);
}

test('a shopper browses the store from home to a product, then searches', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const prefix = english ? '/en' : '';
  const readViolations = await openStore(page);

  const home = await page.goto(`http://${store.host}${prefix}/`);
  expect(home?.status()).toBe(200);
  await expect(page).toHaveTitle(store.name);
  await expectDocumentDirection(page, testInfo);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(store.name);
  await expectNoAccessibilityViolations(page, testInfo);

  // The "shop by category" card leads to the collection.
  await page
    .locator(
      `a.category-card[href="${prefix}/collections/${encodeURIComponent(store.collections.shirts)}"]`,
    )
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('قمصان');
  await expect(page.getByText(english ? '3 products' : '3 منتجات')).toBeVisible();
  await page.getByLabel(english ? 'Sort' : 'الترتيب').selectOption('price_desc');
  await page.getByRole('button', { name: english ? 'Apply' : 'تطبيق' }).click();
  await expect(page).toHaveURL(/sort=price_desc/u);
  await expectNoAccessibilityViolations(page, testInfo);

  // The most expensive shirt comes first; its page shows the sale and the coming-soon button.
  await page.locator('.card__title a').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    english ? 'Wrap Linen Shirt' : 'قميص كتان ملفوف',
  );
  await expect(
    page.getByRole('button', { name: english ? 'Add to cart' : 'أضف إلى السلة' }),
  ).toBeDisabled();
  await expectNoAccessibilityViolations(page, testInfo);

  // Search, Arabic folded on the server: "قميص" finds the four shirts (the dress too).
  await page.goto(
    `http://${store.host}${prefix}/search?q=${encodeURIComponent(english ? 'Shirt' : 'قميص')}`,
  );
  await expect(page.locator('.card')).toHaveCount(4);

  const missing = await page.goto(`http://${store.host}${prefix}/products/nothing-here`);
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    english ? 'This page is on holiday' : 'هذه الصفحة في إجازة',
  );
  await expectNoAccessibilityViolations(page, testInfo);
  expect(await readViolations()).toEqual([]);
});

test('switches language on the same page, and shows a sold-out product as unavailable', async ({
  page,
}) => {
  await openStore(page);
  await page.goto(`http://${store.host}/products/${encodeURIComponent(store.products.soldOut)}`);
  await expect(page.getByText('غير متوفر حاليًا')).toBeVisible();
  await page.getByRole('link', { name: /English/u }).click();
  await expect(page).toHaveURL(new RegExp(`/en/products/`, 'u'));
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wool Blend Scarf');
  await expect(page.getByText('Currently unavailable')).toBeVisible();
});

test('shows the theme settings the merchant published, in each language', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const readViolations = await openStore(page);
  await page.goto(`http://${store.host}${english ? '/en' : ''}/`);
  await expect(page.locator('.announcement')).toHaveText(
    english ? 'Free delivery over 50 JOD' : 'توصيل مجاني للطلبات فوق 50 دينارًا',
  );
  await expect(page.locator('.values__item')).toHaveCount(2);
  await expect(
    page.getByRole('heading', { name: english ? 'Linen from Amman' : 'كتان من عمّان' }),
  ).toBeVisible();
  await expect(page.locator('.story img')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: english ? 'Linen picks' : 'مختارات الكتان' }),
  ).toBeVisible();
  // The featured products are the linen collection's four.
  await expect(page.locator('.section .card')).toHaveCount(4);
  await expect(page.locator('.footer__about')).toHaveText(
    english ? 'Linen clothing from Amman.' : 'ملابس كتان من عمّان.',
  );
  // The merchant's colour reaches the buttons through the second, fingerprinted style.
  const accent = await page
    .locator('.hero .button--primary')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(accent).toBe('rgb(15, 118, 110)');
  await expectNoAccessibilityViolations(page, testInfo);
  expect(await readViolations()).toEqual([]);
});
