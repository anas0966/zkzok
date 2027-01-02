// A store that sells, and orders placed as the storefront places them, for the orders' e2e
// tests (P4-06b, P4-07c).
import { expect, type Locator, type Page } from '@playwright/test';
import {
  ADMIN_URL,
  createProductAsNewUser,
  createPageGraphql,
  requestGraphqlAsPage,
  type AdminText,
} from './session.ts';
import {
  API_URL,
  buildShopperHeaders,
  configureStoreSales,
  startShopperCart,
  submitCartOrder,
  type E2eShopper,
} from '@zkzok/testing';

/**
 * Places the order of a cart and gives its number.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param shopper - The customer's name, way to pay and email.
 * @returns The order's number.
 * @see submitCartOrder - the order.
 */
export async function placeCartOrder(
  page: Page,
  storeId: string,
  cartToken: string,
  shopper: E2eShopper,
): Promise<number> {
  return (await submitCartOrder(page.request, storeId, cartToken, shopper)).number;
}

/**
 * Places a card order and pays it as a shopper would on the payment app's page (P5-05): the
 * payment simulator's test card that goes through. Resolves once the order is paid, which
 * only the app's signed webhook makes it.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store (taking cards).
 * @param variantId - The variant sold.
 * @returns The order's number.
 */
export async function placePaidCardOrder(
  page: Page,
  storeId: string,
  variantId: string,
): Promise<number> {
  const cartToken = await startShopperCart(page.request, storeId, variantId);
  const order = await submitCartOrder(page.request, storeId, cartToken, {
    firstName: 'Ahmad',
    paymentMethod: 'card',
  });
  const headers = { ...buildShopperHeaders(), 'x-order-token': order.trackingToken };
  const base = `${API_URL}/checkout/v1/stores/${storeId}/order/payment`;
  const started = await page.request.post(base, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: { returnUrl: 'http://shop.example/orders/back', fields: false },
  });
  const { url } = (await started.json()) as { url: string };
  const target = new URL(url);
  // The app's page, as its form posts it (the simulator reachable at the API here).
  await page.request.post(`${API_URL}${target.pathname}${target.search}`, {
    form: {
      secret: target.searchParams.get('secret') ?? '',
      number: '4242424242424242',
      expiry: '12 / 39',
      cvc: '123',
    },
    maxRedirects: 0,
  });
  await expect
    .poll(async () => {
      const state = await page.request.get(base, { headers });
      return ((await state.json()) as { paid: boolean }).paid;
    })
    .toBe(true);
  return order.number;
}

/**
 * Places an order the way the storefront does: a cart with one unit, then its order.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store.
 * @param variantId - The variant sold.
 * @param shopper - The customer's name, way to pay and email.
 * @returns The order's number.
 * @see placeCartOrder - the order of a cart.
 */
export async function placeShopperOrder(
  page: Page,
  storeId: string,
  variantId: string,
  shopper: E2eShopper,
): Promise<number> {
  return placeCartOrder(
    page,
    storeId,
    await startShopperCart(page.request, storeId, variantId),
    shopper,
  );
}

/**
 * Finds an order's link in the list: its number alone in the table, or at the start of its
 * stacked row on a phone.
 *
 * @param page - The page.
 * @param number - The order's number.
 * @returns The link.
 */
export function findOrderLink(page: Page, number: number): Locator {
  return page.getByRole('link', { name: new RegExp(`^#\\W*${String(number)}(?!\\d)`, 'u') });
}

/**
 * Opens a shop for the store and puts units of a variant there, as received.
 *
 * @param page - The owner's page.
 * @param storeId - The store.
 * @param variantId - The variant.
 * @param name - The shop's name.
 * @param units - The units received.
 * @returns The shop's location id.
 */
export async function createStockedLocation(
  page: Page,
  storeId: string,
  variantId: string,
  name: string,
  units: number,
): Promise<string> {
  const shop = await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: LocationInput!) { createStoreLocation(storeId: $storeId, input: $input) { locationId } }',
    { storeId, input: { name, kind: 'retail', country: 'JO' } },
  );
  const locationId = (shop['createStoreLocation'] as { locationId: string }[])[0]?.locationId ?? '';
  await requestGraphqlAsPage(
    page,
    'mutation ($storeId: ID!, $input: InventoryAdjustmentInput!) { adjustInventory(storeId: $storeId, input: $input) { onHand } }',
    { storeId, input: { locationId, variantId, delta: units, reason: 'received' } },
  );
  return locationId;
}

/**
 * Opens a store that sells, as a new owner: a linen shirt (49 JOD, stock not tracked), Jordan
 * with Standard shipping, cash on delivery and bank transfers.
 *
 * @param page - The new owner's page.
 * @returns The store and the shirt's variant.
 */
export async function openSellingStore(
  page: Page,
): Promise<{ storeId: string; variantId: string }> {
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ priceMinor: 49_000, trackQuantity: false }],
  });
  await configureStoreSales(createPageGraphql(page), storeId);
  return { storeId, variantId: variantIds[0] ?? '' };
}

/**
 * Opens a selling store as a new owner and places one cash-on-delivery order in it, by Rana.
 *
 * @param page - The new owner's page.
 * @returns The store, the shirt's variant, and the order's number.
 * @see openSellingStore - the store.
 * @see placeShopperOrder - the order.
 */
export async function openStoreWithOrder(
  page: Page,
): Promise<{ storeId: string; variantId: string; number: number }> {
  const { storeId, variantId } = await openSellingStore(page);
  const number = await placeShopperOrder(page, storeId, variantId, {
    firstName: 'Rana',
    paymentMethod: 'cod',
  });
  return { storeId, variantId, number };
}

/**
 * Opens a store that sells a stocked shirt, as a new owner: ten units at its shop "Abdoun",
 * Jordan with Standard shipping, cash on delivery and bank transfers (P4-07c, P5-08).
 *
 * @param page - The new owner's page.
 * @returns The store and the shirt's variant.
 * @see createStockedLocation - the shop.
 * @see configureStoreSales - the shipping and payments.
 */
export async function openStockedStore(
  page: Page,
): Promise<{ storeId: string; variantId: string }> {
  const { storeId, variantIds } = await createProductAsNewUser(page, {
    title: 'Linen Shirt',
    status: 'active',
    variants: [{ sku: 'LS-M', priceMinor: 49_000 }],
  });
  const variantId = variantIds[0] ?? '';
  await createStockedLocation(page, storeId, variantId, 'Abdoun', 10);
  await configureStoreSales(createPageGraphql(page), storeId);
  return { storeId, variantId };
}

/**
 * Opens an order from the orders list, confirms it by hand, and opens its fulfil page (57).
 *
 * @param page - The owner's page.
 * @param text - The admin's texts in the test's language.
 * @param storeId - The store.
 * @param number - The order's number.
 * @returns Resolves on the fulfil page.
 * @see findOrderLink - the order's row.
 */
export async function openOrderFulfilPage(
  page: Page,
  text: AdminText,
  storeId: string,
  number: number,
): Promise<void> {
  await page.goto(`${ADMIN_URL}/s/${storeId}/orders`);
  await findOrderLink(page, number).first().click();
  await page.getByRole('button', { name: text['orders.action.confirm'], exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: text['orders.action.confirm'], exact: true })
    .click();
  await expect(page.getByText(text['orders.toast.confirmed'], { exact: true })).toBeVisible();
  await page.getByRole('link', { name: text['orders.action.fulfill'] }).click();
  await expect(page.getByRole('heading', { level: 1, name: text['fulfill.title'] })).toBeVisible();
}
