/**
 * The checkout on a real store (P4-05): the Worker on workerd, the platform API, the database
 * and the local message inbox. A shopper checks out a cart with cash on delivery, receives
 * the code on (local) WhatsApp and confirms the order; without JavaScript, another pays by
 * transfer and sees the whole IBAN. axe passes on each page and the page policy holds.
 */
import { randomInt } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix, waitForEmail } from '@zkzok/testing';
import themeAr from '../themes/default/locales/ar.json' with { type: 'json' };
import themeEn from '../themes/default/locales/en.json' with { type: 'json' };
import { prepareStoreCheckout, seedStore, type SeededStore } from './seed-store.ts';
import { openStore } from './store-browser.ts';

let store: SeededStore;

test.beforeAll(async () => {
  store = await seedStore();
  await prepareStoreCheckout(store);
});

/**
 * Makes a Jordanian mobile number of its own, so the local inbox holds only this test's code.
 *
 * @returns The number's digits after `+962`.
 */
function createTestPhone(): string {
  return `79${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
}

/**
 * Fills the checkout's delivery fields (the governorate first: choosing it prices again).
 *
 * @param page - The checkout page.
 * @param phone - The number after `+962`.
 * @param island - Whether the page runs its island (JavaScript on).
 * @returns Resolves once filled.
 */
async function fillCheckoutForm(page: Page, phone: string, island: boolean): Promise<void> {
  // With JavaScript the island prices the governorate at once: the page loads again.
  await Promise.all([
    island ? page.waitForEvent('framenavigated') : Promise.resolve(),
    page.locator('#checkout-region').selectOption('JO-AM'),
  ]);
  await page.waitForLoadState('load');
  await expect(page.locator('#checkout-region')).toHaveValue('JO-AM');
  await page.locator('#checkout-email').fill('ahmad@example.com');
  await page.locator('#checkout-first-name').fill('Ahmad');
  await page.locator('#checkout-last-name').fill('Saleh');
  await page.locator('#checkout-address1').fill('Rainbow St 12');
  await page.locator('#checkout-city').fill('Amman');
  await page.locator('#checkout-phone').fill(`+962 ${phone}`);
}

test('checks out with cash on delivery and confirms the order with its WhatsApp code', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = locale === 'en' ? themeEn : themeAr;
  const prefix = locale === 'en' ? '/en' : '';
  const readViolations = await openStore(page, store.host);
  await page.goto(
    `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`,
  );
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  await expect(page.locator('dialog[data-drawer]')).toBeVisible();
  await page.goto(`http://${store.host}${prefix}/cart`);
  await page.getByRole('link', { name: text['cart.checkout'] }).click();

  // The checkout (30): Standard in Jordan, cash on delivery first, with its fee.
  await expect(page.locator('.checkout-header')).toBeVisible();
  const phone = createTestPhone();
  await fillCheckoutForm(page, phone, true);
  await expect(page.getByText('Standard')).toBeVisible();
  await expect(page.locator('input[name="payment_method"][value="cod"]')).toBeChecked();
  // 49 + 3 shipping + 2 cash on delivery.
  await expect(page.locator('.order-totals__total')).toContainText('54.000');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: new RegExp(text['checkout.place'], 'u') }).click();

  // The order's page asks for the code (148), sent to the local WhatsApp inbox.
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ahmad');
  await expect(page.getByText(text['order.status.unconfirmed'])).toBeVisible();
  const message = await waitForEmail(`962${phone}@whatsapp.local`);
  const code = /\d{6}/u.exec(message.text)?.[0] ?? '';
  expect(code).toMatch(/^\d{6}$/u);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.locator('#order-code').fill(code === '000000' ? '111111' : '000000');
  await page.getByRole('button', { name: text['order.code_confirm'] }).click();
  await expect(page.getByText(text['order.notice.code_invalid'])).toBeVisible();
  await page.locator('#order-code').fill(code);
  await page.getByRole('button', { name: text['order.code_confirm'] }).click();
  await expect(page.getByText(text['order.notice.confirmed'])).toBeVisible();
  await expect(page.locator('#order-code')).toHaveCount(0);
  // The cart is empty once ordered.
  await expect(page.locator('[data-cart-count]')).toBeHidden();
  expect(await readViolations()).toEqual([]);
});

test('pays by transfer without JavaScript and sees the whole IBAN', async ({
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = locale === 'en' ? themeEn : themeAr;
  const prefix = locale === 'en' ? '/en' : '';
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const page = await plain.newPage();
  await openStore(page, store.host);
  await page.goto(
    `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`,
  );
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  await page.getByRole('link', { name: text['cart.checkout'] }).click();
  // Without the island, "Update" prices the governorate and the way to pay.
  await page.locator('#checkout-region').selectOption('JO-AM');
  await page.locator('input[name="payment_method"][value="bank_transfer"]').check();
  await page.getByRole('button', { name: text['checkout.update'] }).click();
  await expect(page.locator('.order-totals__total')).toContainText('52.000');
  await fillCheckoutForm(page, createTestPhone(), false);
  await page.getByRole('button', { name: new RegExp(text['checkout.place'], 'u') }).click();
  await expect(page.getByText(text['order.status.awaiting_payment'])).toBeVisible();
  await expect(page.getByText('JO94CBJO0010000000000131000302')).toBeVisible();
  await plain.close();
});
