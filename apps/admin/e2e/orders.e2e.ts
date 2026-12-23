// The orders screens (14, 17) against the real API (docs/tasks/P4-06-admin-orders.md,
// P4-06b): a store that sells receives a cash-on-delivery order and a bank-transfer order
// through the checkout's routes (as the storefront sends them); the owner finds them in the
// list by tab and search, opens one, confirms it by hand and writes a note, then marks the
// transfer received; the activity log records it. In both languages, on a phone and a computer.
import { randomInt } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import {
  ADMIN_URL,
  TEXT,
  createProductAsNewUser,
  matchMessage,
  requestGraphqlAsPage,
} from './session.ts';

/** The API, as the storefront Worker calls it. */
const API_URL = 'http://127.0.0.1:3000';

/**
 * Sets the store up to sell in Jordan: a zone with Standard (3 JOD) and cash on delivery,
 * and bank transfers.
 *
 * @param page - The owner's page.
 * @param storeId - The store.
 * @returns Resolves once set.
 */
async function prepareStoreSales(page: Page, storeId: string): Promise<void> {
  const zone = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: ShippingZoneInput!) { saveShippingZone(storeId: $storeId, input: $input) { id } }',
    {
      storeId,
      input: { name: 'Jordan', countries: ['JO'], rates: [{ name: 'Standard', price: 3000 }] },
    },
  );
  const zoneId = (zone['saveShippingZone'] as { id: string }).id;
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $zoneId: ID!) { updateShippingZoneCod(storeId: $storeId, zoneId: $zoneId, input: { codEnabled: true, codFee: 2000 }) { id } }',
    { storeId, zoneId },
  );
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: PaymentSettingsInput!) { saveStorePaymentSettings(storeId: $storeId, input: $input) { codEnabled } }',
    {
      storeId,
      input: {
        codEnabled: true,
        bankTransfer: {
          enabled: true,
          bankName: 'Arab Bank',
          accountHolder: 'Urban Threads',
          iban: 'JO94CBJO0010000000000131000302',
        },
      },
    },
  );
}

/**
 * Places an order the way the storefront does: a cart with one unit, the checkout's quote
 * for its rate, then the order.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store.
 * @param variantId - The variant sold.
 * @param shopper - The customer's name and way to pay.
 * @param shopper.firstName - Their first name.
 * @param shopper.paymentMethod - How they pay.
 * @returns The order's number.
 */
async function placeShopperOrder(
  page: Page,
  storeId: string,
  variantId: string,
  shopper: { readonly firstName: string; readonly paymentMethod: 'cod' | 'bank_transfer' },
): Promise<number> {
  const headers = {
    authorization: `Bearer ${process.env['STOREFRONT_API_TOKEN'] ?? ''}`,
    'x-client-address': `198.51.100.${String(randomInt(1, 250))}`,
  };
  const base = `${API_URL}/checkout/v1/stores/${storeId}`;
  const added = await page.request.post(`${base}/cart/lines?locale=en`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { variantId, quantity: 1 },
  });
  const cartToken = ((await added.json()) as { token: string }).token;
  const quote = await page.request.get(`${base}/checkout?country=JO&region=JO-AM&locale=en`, {
    headers: { ...headers, 'x-cart-token': cartToken },
  });
  const rateId = ((await quote.json()) as { rateId: string }).rateId;
  const placed = await page.request.post(`${base}/orders?locale=en`, {
    headers: { ...headers, 'x-cart-token': cartToken },
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: {
      idempotencyKey: `e2e-${String(randomInt(1e9))}-order-key`,
      email: 'shopper@example.com',
      phone: `+96279${String(randomInt(1e7)).padStart(7, '0')}`,
      firstName: shopper.firstName,
      lastName: 'Saleh',
      address1: 'Rainbow St 12',
      city: 'Amman',
      region: 'JO-AM',
      country: 'JO',
      rateId,
      paymentMethod: shopper.paymentMethod,
    },
  });
  expect(placed.status()).toBe(201);
  return ((await placed.json()) as { number: number }).number;
}

/**
 * Finds an order's link in the list: its number alone in the table, or at the start of its
 * stacked row on a phone.
 *
 * @param page - The page.
 * @param number - The order's number.
 * @returns The link.
 */
function findOrderLink(page: Page, number: number): Locator {
  return page.getByRole('link', { name: new RegExp(`^#\\W*${String(number)}(?!\\d)`, 'u') });
}

test('an owner finds orders, confirms one by hand and marks a transfer received', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ priceMinor: 49_000, trackQuantity: false }],
  });
  await prepareStoreSales(page, storeId);
  const cod = await placeShopperOrder(page, storeId, variantIds[0] ?? '', {
    firstName: 'Ahmad',
    paymentMethod: 'cod',
  });
  const transfer = await placeShopperOrder(page, storeId, variantIds[0] ?? '', {
    firstName: 'Rana',
    paymentMethod: 'bank_transfer',
  });

  // The list (14): both orders, the cash-on-delivery one to confirm.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await expect(page.getByRole('heading', { level: 1, name: text['orders.title'] })).toBeVisible();
  const codLink = findOrderLink(page, cod);
  await expect(codLink.first()).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page
    .getByRole('radio', {
      name: matchMessage(text['orders.tabCount'], {
        label: text['orders.tab.toConfirm'],
        count: '1',
      }),
    })
    .click();
  await expect(findOrderLink(page, transfer)).toHaveCount(0);
  await page
    .getByRole('radio', {
      name: matchMessage(text['orders.tabCount'], { label: text['orders.tab.all'], count: '2' }),
    })
    .click();
  await page.getByRole('searchbox', { name: text['orders.searchLabel'] }).fill('Rana');
  await expect(codLink).toHaveCount(0);

  // The cash-on-delivery order (17): confirmed by hand, with a note.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await codLink.first().click();
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: matchMessage(text['orders.number'], { number: String(cod) }),
    }),
  ).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  const prompt = page.getByRole('dialog');
  await prompt.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  await expect(page.getByText(text['orders.toast.confirmed'], { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: text['orders.action.confirm'], exact: true }),
  ).toHaveCount(0);
  await page.getByLabel(text['orders.timeline.noteLabel']).fill('Called, confirmed');
  await page.getByRole('button', { name: text['orders.timeline.post'] }).click();
  await expect(page.getByText('Called, confirmed')).toBeVisible();

  // The transfer: marked received, so it is paid and confirmed.
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders?tab=unpaid`);
  await findOrderLink(page, transfer).first().click();
  await page.getByRole('button', { name: text['orders.action.markPaid'] }).click();
  await expect(page.getByText(text['orders.toast.paid'], { exact: true })).toBeVisible();
  await expect(page.getByText(text['orders.payment.paid']).first()).toBeVisible();
});
