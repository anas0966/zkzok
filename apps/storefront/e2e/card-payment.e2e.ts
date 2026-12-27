/**
 * Card payments on a real store (P5-05, ADR-0030): the Worker on workerd, the platform API
 * with its payment simulator, the worker app and the database. A verified store with Stripe
 * (simulated) installed: the shopper's first card is declined (146), the next asks for the
 * bank's code (147) and pays; the order is paid only once the signed webhook lands. Another
 * pays without JavaScript on the app's own page and comes back; a third moves to cash on
 * delivery after a decline. axe passes on the payment step and the page policy holds.
 */
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import {
  createTestPaymentDependencies,
  enableTestCardPayments,
} from '@zkzok/core/testing/verification';
import { closeDatabaseClient, createDatabaseClient } from '@zkzok/db';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import { seedCheckoutStore, type SeededStore } from './seed-store.ts';
import {
  THEME_TEXT,
  WORKER,
  createTestPhone,
  fillCheckoutForm,
  openPaymentSimulator,
  openStore,
} from './store-browser.ts';

/** The simulator's test cards (docs/tasks/P5-05-checkout-payments.md). */
const CARDS = {
  approved: '4242424242424242',
  declined: '4000000000000002',
  bankCheck: '4000000000003220',
} as const;

/** The island asks for the payment's state every 2 s; a webhook lands within a moment. */
const PAYMENT_TIMEOUT = 20_000;

let store: SeededStore;

test.beforeAll(async () => {
  store = await seedCheckoutStore();
  const client = createDatabaseClient(process.env['DATABASE_URL'] ?? '', {
    applicationName: 'seed',
  });
  try {
    await enableTestCardPayments(
      createTestPaymentDependencies(client, process.env),
      store.owner,
      store.storeId,
    );
  } finally {
    await closeDatabaseClient(client);
  }
});

/**
 * Puts the shirt in the cart and places a card order, as a shopper would.
 *
 * @param page - The page (its store already open).
 * @param locale - The store's language for the test.
 * @param island - Whether JavaScript runs.
 * @returns Resolves on the order's payment step.
 */
async function placeCardOrder(page: Page, locale: 'ar' | 'en', island: boolean): Promise<void> {
  const text = THEME_TEXT[locale];
  const prefix = locale === 'en' ? '/en' : '';
  await page.goto(
    `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`,
  );
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  // With JavaScript the line is added in place, and the cart drawer opens.
  if (island) await expect(page.locator('dialog[data-drawer]')).toBeVisible();
  await page.goto(`http://${store.host}${prefix}/cart`);
  await page.getByRole('link', { name: text['cart.checkout'] }).click();
  await fillCheckoutForm(page, createTestPhone(), island);
  // The card comes first, and its button goes on to the payment.
  await expect(page.locator('input[name="payment_method"][value="card"]')).toBeChecked();
  await page
    .getByRole('button', {
      name: new RegExp(text['checkout.place_card'].split(' · ')[0] ?? '', 'u'),
    })
    .click();
  await expect(page.getByRole('heading', { name: text['order.card.title'] })).toBeVisible();
}

/**
 * Types a card into the payment app's fields and pays.
 *
 * @param fields - The app's framed fields.
 * @param number - The card number.
 * @returns Resolves once sent.
 */
async function payWithCard(fields: FrameLocator, number: string): Promise<void> {
  await fields.getByLabel('Card number').fill(number);
  await fields.getByLabel('MM / YY').fill('12 / 39');
  await fields.getByLabel('Security code').fill('123');
  await fields.getByRole('button', { name: /^Pay / }).click();
}

test('a declined card, then the bank’s check, then the order is paid', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = THEME_TEXT[locale];
  const readViolations = await openStore(page, store.host);
  await openPaymentSimulator(page);
  await placeCardOrder(page, locale, true);
  await expectNoAccessibilityViolations(page, testInfo);
  const fields = page.frameLocator('iframe.card-payment__fields');

  // 146: declined, without the bank's reason; the same payment takes another card.
  await payWithCard(fields, CARDS.declined);
  const declined = page.locator('[data-declined]');
  await expect(declined).toBeVisible({ timeout: PAYMENT_TIMEOUT });
  await expect(declined).toContainText(text['order.card.declined_title']);
  await expect(declined).not.toContainText('card_declined');

  // 147: the bank's check opens as a dialog over the page.
  await payWithCard(fields, CARDS.bankCheck);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: PAYMENT_TIMEOUT });
  await expect(declined).toBeHidden();
  await fields.getByLabel('Code').fill('123456');
  await fields.getByRole('button', { name: 'Confirm payment' }).click();

  // Paid once the webhook landed: the page shows the confirmed order.
  await expect(page.getByText(text['order.status.confirmed']).first()).toBeVisible({
    timeout: PAYMENT_TIMEOUT,
  });
  await expect(page.locator('card-payment')).toHaveCount(0);
  expect(await readViolations()).toEqual([]);
});

test('pays on the app’s own page without JavaScript and comes back paid', async ({
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = THEME_TEXT[locale];
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const page = await plain.newPage();
  await openStore(page, store.host);
  await openPaymentSimulator(page);
  // Without the island, "Update" prices the governorate.
  const prefix = locale === 'en' ? '/en' : '';
  await page.goto(
    `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`,
  );
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  await page.getByRole('link', { name: text['cart.checkout'] }).click();
  await page.locator('#checkout-region').selectOption('JO-AM');
  await page.getByRole('button', { name: text['checkout.update'] }).click();
  await fillCheckoutForm(page, createTestPhone(), false);
  await page
    .getByRole('button', {
      name: new RegExp(text['checkout.place_card'].split(' · ')[0] ?? '', 'u'),
    })
    .click();
  // The framed fields need JavaScript: the link to the app's page shows instead.
  const total = (await page.locator('.order-totals__total').textContent()) ?? '';
  expect(total).not.toBe('');
  const link = page.locator('a[href$="/pay"]').first();
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/\/orders\/[\w-]{43}\/pay$/u);
  // The store sends the shopper to the app's page. The headless Chromium shell shows no page
  // reached through a fulfilled redirect, so the test reads the store's answer, then opens it.
  const sent = await page.request.get(`${WORKER}${href}`, {
    headers: { host: store.host },
    maxRedirects: 0,
  });
  expect(sent.status()).toBe(303);
  await page.goto(sent.headers()['location'] ?? '');
  await expect(page.getByRole('heading', { name: 'Card details' })).toBeVisible();
  await page.getByLabel('Card number').fill(CARDS.approved);
  await page.getByLabel('MM / YY').fill('12 / 39');
  await page.getByLabel('Security code').fill('123');
  await page.getByRole('button', { name: /^Pay / }).click();
  await expect(page.getByText(text['order.status.confirmed']).first()).toBeVisible({
    timeout: PAYMENT_TIMEOUT,
  });
  await plain.close();
});

test('moves to cash on delivery after a declined card', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = THEME_TEXT[locale];
  await openStore(page, store.host);
  await openPaymentSimulator(page);
  await placeCardOrder(page, locale, true);
  await payWithCard(page.frameLocator('iframe.card-payment__fields'), CARDS.declined);
  await expect(page.locator('[data-declined]')).toBeVisible({ timeout: PAYMENT_TIMEOUT });
  await page.getByRole('button', { name: text['order.card.switch_cod'] }).click();
  await expect(page.getByText(text['order.notice.switched_cod'])).toBeVisible();
  await expect(page.getByText(text['order.status.unconfirmed'])).toBeVisible();
  await expect(page.locator('#order-code')).toBeVisible();
});
