/**
 * A store that sells, and orders placed as the storefront places them, for the e2e tests of the
 * admin (P4-06b, P4-07c) and the phone (P6-04).
 * @module testing
 */
import { randomInt, randomUUID } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';

/** The API the Worker's checkout routes answer at (e2e). */
export const API_URL = 'http://127.0.0.1:3000';

/** Runs a GraphQL operation as the store's owner, returning its data. */
export type OwnerGraphql = (
  query: string,
  variables: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/**
 * Creates a store with the setup wizard finished through the API (screens 03–05): Jordan
 * first, Arabic and English, JOD and USD, and the Pro plan, so a test starts in a selling
 * store.
 *
 * @param graphql - Runs a GraphQL operation as the new store's owner.
 * @param options - The store's name and its subdomain's prefix.
 * @param options.name - Its name (default "E2E Store").
 * @param options.subdomainPrefix - Its subdomain before a random part (default `e2e`).
 * @returns The store's id.
 * @throws Error when a step is refused.
 */
export async function createFinishedStore(
  graphql: OwnerGraphql,
  { name = 'E2E Store', subdomainPrefix = 'e2e' }: { name?: string; subdomainPrefix?: string } = {},
): Promise<string> {
  const created = await graphql(
    'mutation ($input: StoreDetailsInput!) { createStore(input: $input) { id } }',
    {
      input: {
        name,
        subdomain: `${subdomainPrefix}-${randomUUID().slice(0, 8)}`,
        industry: 'fashion',
        country: 'JO',
        sellingStage: 'starting',
      },
    },
  );
  const { id } = created['createStore'] as { id: string };
  await graphql(
    'mutation ($id: ID!, $input: StoreMarketsInput!) { updateStoreMarkets(storeId: $id, input: $input) { id } }',
    {
      id,
      input: {
        languages: ['ar', 'en'],
        defaultLanguage: 'ar',
        currencies: ['JOD', 'USD'],
        defaultCurrency: 'JOD',
        primaryMarket: 'JO',
        // A second market for the product editor's prices by market (P2-05).
        otherMarkets: ['SA'],
      },
    },
  );
  await graphql(
    'mutation ($id: ID!) { chooseStorePlan(storeId: $id, input: { plan: pro, billingInterval: monthly }) { id } }',
    { id },
  );
  return id;
}

/**
 * Sets the store up to sell in Jordan: a zone with Standard (3 JOD) and cash on delivery,
 * and bank transfers.
 *
 * @param graphql - Runs a GraphQL operation as the store's owner.
 * @param storeId - The store.
 * @returns Resolves once set.
 */
export async function configureStoreSales(graphql: OwnerGraphql, storeId: string): Promise<void> {
  const zone = await graphql(
    'mutation ($storeId: ID!, $input: ShippingZoneInput!) { saveShippingZone(storeId: $storeId, input: $input) { id } }',
    {
      storeId,
      input: { name: 'Jordan', countries: ['JO'], rates: [{ name: 'Standard', price: 3000 }] },
    },
  );
  const zoneId = (zone['saveShippingZone'] as { id: string }).id;
  await graphql(
    'mutation ($storeId: ID!, $zoneId: ID!) { updateShippingZoneCod(storeId: $storeId, zoneId: $zoneId, input: { codEnabled: true, codFee: 2000 }) { id } }',
    { storeId, zoneId },
  );
  await graphql(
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
export interface E2eShopper {
  readonly firstName: string;
  readonly paymentMethod: 'cod' | 'bank_transfer' | 'card';
  readonly email?: string;
  /** The customer's number (E.164); a random Jordanian one otherwise. */
  readonly phone?: string;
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
 * @param request - Playwright's request context.
 * @param storeId - The store.
 * @param variantId - The variant sold.
 * @returns The cart's token.
 */
export async function startShopperCart(
  request: APIRequestContext,
  storeId: string,
  variantId: string,
): Promise<string> {
  const added = await request.post(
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
 * @param request - Playwright's request context.
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param shopper - The customer's name, way to pay, email and number.
 * @returns The order's number and its tracking token (the shopper's key to its page).
 */
export async function submitCartOrder(
  request: APIRequestContext,
  storeId: string,
  cartToken: string,
  shopper: E2eShopper,
): Promise<{ readonly number: number; readonly trackingToken: string }> {
  const base = `${API_URL}/checkout/v1/stores/${storeId}`;
  const headers = buildShopperHeaders(cartToken);
  const quote = await request.get(`${base}/checkout?country=JO&region=JO-AM&locale=en`, {
    headers,
  });
  const rateId = ((await quote.json()) as { rateId: string }).rateId;
  const placed = await request.post(`${base}/orders?locale=en`, {
    headers,
    // eslint-disable-next-line id-denylist -- Playwright's request option name.
    data: {
      idempotencyKey: `e2e-${String(randomInt(1e9))}-order-key`,
      email: shopper.email ?? 'shopper@example.com',
      phone: shopper.phone ?? `+96279${String(randomInt(1e7)).padStart(7, '0')}`,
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
  return (await placed.json()) as { number: number; trackingToken: string };
}
