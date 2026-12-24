// A store that sells, and orders placed as the storefront places them, for the orders' e2e
// tests (P4-06b, P4-07c).
import { randomInt } from 'node:crypto';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProductAsNewUser, requestGraphqlAsPage } from './session.ts';

/** The API, as the storefront Worker calls it. */
/** The API the Worker's checkout routes answer at (e2e). */
export const API_URL = 'http://127.0.0.1:3000';

/**
 * Sets the store up to sell in Jordan: a zone with Standard (3 JOD) and cash on delivery,
 * and bank transfers.
 *
 * @param page - The owner's page.
 * @param storeId - The store.
 * @returns Resolves once set.
 */
export async function prepareStoreSales(page: Page, storeId: string): Promise<void> {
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

/** The shopper's details an e2e order or checkout uses. */
interface E2eShopper {
  readonly firstName: string;
  readonly paymentMethod: 'cod' | 'bank_transfer';
  readonly email?: string;
}

/**
 * Builds the headers of a shopper's checkout request, as the Worker sends them: its token and
 * an address of its own (so the write limits never meet).
 *
 * @param cartToken - The cart's token, if any.
 * @returns The headers.
 */
export function buildShopperHeaders(cartToken?: string): Record<string, string> {
  return {
    authorization: `Bearer ${process.env['STOREFRONT_API_TOKEN'] ?? ''}`,
    'x-client-address': `198.51.100.${String(randomInt(1, 250))}`,
    ...(cartToken ? { 'x-cart-token': cartToken } : {}),
  };
}

/**
 * Starts a cart with one unit of a variant, as the storefront does.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store.
 * @param variantId - The variant sold.
 * @returns The cart's token.
 */
export async function startShopperCart(
  page: Page,
  storeId: string,
  variantId: string,
): Promise<string> {
  const added = await page.request.post(
    `${API_URL}/checkout/v1/stores/${storeId}/cart/lines?locale=en`,
    {
      headers: buildShopperHeaders(),
      // eslint-disable-next-line id-denylist -- Playwright's request option name.
      data: { variantId, quantity: 1 },
    },
  );
  return ((await added.json()) as { token: string }).token;
}

/**
 * Places the order of a cart as the storefront does: the checkout's quote for its rate, then
 * the order.
 *
 * @param page - Any page (for its request context).
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param shopper - The customer's name, way to pay and email.
 * @returns The order's number.
 */
export async function placeCartOrder(
  page: Page,
  storeId: string,
  cartToken: string,
  shopper: E2eShopper,
): Promise<number> {
  const base = `${API_URL}/checkout/v1/stores/${storeId}`;
  const headers = buildShopperHeaders(cartToken);
  const quote = await page.request.get(`${base}/checkout?country=JO&region=JO-AM&locale=en`, {
    headers,
  });
  const rateId = ((await quote.json()) as { rateId: string }).rateId;
  const placed = await page.request.post(`${base}/orders?locale=en`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: {
      idempotencyKey: `e2e-${String(randomInt(1e9))}-order-key`,
      email: shopper.email ?? 'shopper@example.com',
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
  return placeCartOrder(page, storeId, await startShopperCart(page, storeId, variantId), shopper);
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
  await prepareStoreSales(page, storeId);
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
