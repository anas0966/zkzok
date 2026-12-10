/**
 * The admin on a phone across the matrix (P1-11, Figma 213 and 224b): the content takes the
 * screen's width, the tab bar replaces the sidebar, and the "More" page holds the account's
 * pages, the language, the theme and log out.
 */
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { ADMIN_URL, TEXT, openMorePage, signInAsNewUser } from './session.ts';

/** iPhone 15's screen, the narrowest the admin is designed for. */
const PHONE = { width: 390, height: 844 };

test('fits a phone: tab bar, "More" page, theme, language and log out', async ({
  page,
}, testInfo) => {
  const { locale, colorScheme } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await page.setViewportSize(PHONE);
  await signInAsNewUser(page);
  await page.goto(ADMIN_URL);
  await expect(page.getByRole('heading', { name: text['admin.home.title'] })).toBeVisible();

  // The page has the whole width (16px each side); no sidebar takes it.
  await expect(page.locator('aside')).toBeHidden();
  const main = await page.getByRole('main').boundingBox();
  expect(main?.width ?? 0).toBeGreaterThanOrEqual(PHONE.width - 2);
  const tabs = page.getByRole('navigation', { name: text['admin.navigation'] });
  for (const label of [
    'admin.nav.home',
    'admin.nav.orders',
    'admin.nav.products',
    'admin.nav.more',
  ] as const) {
    await expect(tabs.getByRole('link', { name: text[label] })).toBeVisible();
  }
  await tabs.getByRole('link', { name: text['admin.nav.orders'] }).click();
  await expect(page).toHaveURL(/\/s\/[\da-f-]{36}\/orders$/u);
  await expect(tabs.getByRole('link', { name: text['admin.nav.orders'] })).toHaveAttribute(
    'aria-current',
    'page',
  );

  // "More" (224b) reaches the account's pages.
  await openMorePage(page, text);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('main').getByRole('link', { name: text['admin.nav.team'] }).click();
  await expect(page.getByRole('heading', { name: text['admin.team.title'] })).toBeVisible();
  const teamMain = await page.getByRole('main').boundingBox();
  expect(teamMain?.width ?? 0).toBeGreaterThanOrEqual(PHONE.width - 2);

  // The theme switch there drives the same theme as the desktop header.
  await openMorePage(page, text);
  await page.getByRole('switch', { name: text['admin.darkTheme'] }).click();
  const flipped = colorScheme === 'dark' ? 'light' : 'dark';
  await expect(page.locator('html')).toHaveAttribute('data-theme', flipped);

  // The language row switches the whole admin, which stays on "More".
  await page.getByRole('button', { name: text['admin.more.language'] }).click();
  const other = TEXT[locale === 'ar' ? 'en' : 'ar'];
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'ltr' : 'rtl');
  await expect(page.getByRole('heading', { name: other['admin.nav.more'] })).toBeVisible();

  await page.getByRole('button', { name: other['admin.account.signOut'] }).click();
  await expect(page.getByRole('heading', { name: other['admin.auth.signIn.title'] })).toBeVisible();
});
