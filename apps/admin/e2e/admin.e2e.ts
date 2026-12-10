/**
 * Signed-in merchant admin across the matrix (browser × language × theme), talking to the
 * real API.
 */
import { expect, test } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT as ADMIN_TEXT,
  isPhoneLayout,
  signInAsNewUser,
  switchAdminLanguage,
} from './session.ts';

/** Text the tests look for, per language. */
const TEXT = {
  ar: {
    nav: 'التنقل الرئيسي',
    orders: 'الطلبات',
    products: 'المنتجات',
    ready: 'الخادم متصل',
    noOrders: 'لا طلبات بعد',
    other: 'English',
  },
  en: {
    nav: 'Main navigation',
    orders: 'Orders',
    products: 'Products',
    ready: 'Server connected',
    noOrders: 'No orders yet',
    other: 'العربية',
  },
} as const;

test.describe('merchant admin', () => {
  test.beforeEach(async ({ page }) => {
    await signInAsNewUser(page);
  });

  test('opens in the browser language and theme, passes axe, and reaches the API', async ({
    page,
  }, testInfo) => {
    const { locale, colorScheme } = readTestMatrix(testInfo.project.name);
    await page.goto(`${ADMIN_URL}/orders`);
    await expectDocumentDirection(page, testInfo);
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    const text = TEXT[locale];
    const nav = page.getByRole('navigation', { name: text.nav });
    await expect(nav.getByRole('link', { name: text.orders })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { name: text.noOrders })).toBeVisible();
    // The first check can meet a cold API; the badge retries every 5 s while down.
    await expect(page.getByRole('status').filter({ hasText: text.ready })).toBeVisible({
      timeout: 15_000,
    });
    await expectNoAccessibilityViolations(page, testInfo);
  });

  test('navigates with the sidebar and switches language without reloading', async ({
    page,
  }, testInfo) => {
    const { locale } = readTestMatrix(testInfo.project.name);
    const text = TEXT[locale];
    await page.goto(ADMIN_URL);
    await page
      .getByRole('navigation', { name: text.nav })
      .getByRole('link', { name: text.products })
      .click();
    // A store's sections live under its id (P1-09).
    const products = /\/s\/[\da-f-]{36}\/products$/u;
    await expect(page).toHaveURL(products);
    await switchAdminLanguage(page, ADMIN_TEXT[locale]);
    await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'ltr' : 'rtl');
    await expect(page).toHaveURL(products);
  });

  test('keeps the sidebar at the inline start of the page', async ({ page }, testInfo) => {
    // Phones have no sidebar: their tab bar is covered by mobile.e2e.ts.
    test.skip(isPhoneLayout(page), 'phone layout');
    const { dir } = readTestMatrix(testInfo.project.name);
    await page.goto(ADMIN_URL);
    const sidebar = await page.locator('aside').boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect(sidebar).not.toBeNull();
    const center = (sidebar?.x ?? 0) + (sidebar?.width ?? 0) / 2;
    expect(dir === 'rtl' ? center > width / 2 : center < width / 2).toBe(true);
  });
});
