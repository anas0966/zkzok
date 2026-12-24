/**
 * The shopper's account on a real store (P4-08c): the Worker on workerd, the platform API,
 * the database and the local inbox. A shopper signs in with the code sent to their email,
 * saves an address, checks out with it filled in, confirms the order, and finds it in their
 * account; then signs out. axe passes on each page and the page policy holds.
 */
import { randomInt } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import { seedCheckoutStore, type SeededStore } from './seed-store.ts';
import { THEME_TEXT, openStore } from './store-browser.ts';

let store: SeededStore;

test.beforeAll(async () => {
  store = await seedCheckoutStore();
});

test('signs in with a code, saves an address, checks out with it and finds the order', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = THEME_TEXT[locale];
  const prefix = locale === 'en' ? '/en' : '';
  const shop = `http://${store.host}${prefix}`;
  const readViolations = await openStore(page, store.host);
  const email = `shopper-${String(randomInt(0, 1e9))}@example.com`;
  const phone = `79${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;

  // Signing in (32): the account asks to sign in first, then the code by email.
  await page.goto(`${shop}/account`);
  await expect(
    page.getByRole('heading', { level: 1, name: text['account.login.title'] }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByLabel(text['account.login.contact']).fill(email);
  await page.getByRole('button', { name: text['account.login.continue'] }).click();
  await expect(page.locator('#account-code')).toBeVisible();
  const message = await waitForEmail(email);
  const code = /\d{6}/u.exec(message.text)?.[0] ?? '';
  expect(code).toMatch(/^\d{6}$/u);
  await page.locator('#account-code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: text['account.login.submit'] }).click();
  await expect(page.getByText(text['account.error.code_invalid'])).toBeVisible();
  await page.locator('#account-code').fill(code);
  await page.getByRole('button', { name: text['account.login.submit'] }).click();

  // The overview (33): no orders yet.
  await expect(page.getByText(text['account.notice.signed_in'])).toBeVisible();
  await expect(page.getByText(text['account.no_orders'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // The addresses (35): the first one, in Amman, becomes the default.
  await page.getByRole('link', { name: text['account.title.addresses'] }).click();
  await page.locator('#address-first-name').fill('Rana');
  await page.locator('#address-last-name').fill('Saleh');
  await page.locator('#address-address1').fill('Rainbow St 12');
  await page.locator('#address-city').fill('Amman');
  await page.locator('#address-region').selectOption('JO-AM');
  await page.locator('#address-phone').fill(`+962 ${phone}`);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['account.address.save'] }).click();
  await expect(page.getByText(text['account.notice.address_saved'])).toBeVisible();
  await expect(page.getByText('Rainbow St 12')).toBeVisible();

  // The checkout, filled from the default address.
  await page.goto(`${shop}/products/${encodeURIComponent(store.products.shirt)}`);
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  await expect(page.locator('dialog[data-drawer]')).toBeVisible();
  await page.goto(`${shop}/checkout`);
  await expect(page.locator('#checkout-address1')).toHaveValue('Rainbow St 12');
  await expect(page.locator('#checkout-email')).toHaveValue(email);
  await page.getByRole('button', { name: new RegExp(text['checkout.place'], 'u') }).click();
  const orderCode =
    /\d{6}/u.exec((await waitForEmail(`962${phone}@whatsapp.local`)).text)?.[0] ?? '';
  await page.locator('#order-code').fill(orderCode);
  await page.getByRole('button', { name: text['order.code_confirm'] }).click();
  await expect(page.getByText(text['order.notice.confirmed'])).toBeVisible();

  // The orders (124) and the order (34).
  await page.goto(`${shop}/account/orders`);
  const orderLink = page.locator('.account-orders__link').first();
  await expect(orderLink).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await orderLink.click();
  await expect(page.getByText('Rainbow St 12')).toBeVisible();
  await expect(page.getByText(text['account.not_shipped'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);

  // Signing out: the account asks to sign in again.
  await page.getByRole('button', { name: text['account.logout'] }).click();
  await page.goto(`${shop}/account`);
  await expect(page.getByLabel(text['account.login.contact'])).toBeVisible();
  expect(await readViolations()).toEqual([]);
});
