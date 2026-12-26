// The checkout's routes (docs/tasks/P4-04-cart.md, P4-04a; ADR-0027): the Worker's token, the
// cart's token from its header, refusals mapped to statuses, a write limit per store and
// shopper address, small bodies, and no caching; the shopper's account (P4-08c).
import { CartError } from '@zkzok/core/cart';
import { CustomerError } from '@zkzok/core/customers';
import { OrderError } from '@zkzok/core/orders';
import { describe, expect, it, vi } from 'vitest';
import type { AccountServices } from '../src/account-routes.ts';
import type { CartServices, OrderServices } from '../src/checkout-routes.ts';
import { readApiConfig } from '../src/config.ts';
import { buildServer } from '../src/server.ts';

const TOKEN = 'test-only-storefront-token-of-32-characters';
const STORE = '01a28069-8da3-74ed-bb1d-28ca6d8faf66';
const VARIANT = '01a28069-8da3-74ed-bb1d-28ca6d8faf77';
const CART_TOKEN = 'a'.repeat(43);
const ORDER_TOKEN = 'o'.repeat(43);
const SESSION = 's'.repeat(43);
const CUSTOMER = '01a28069-8da3-74ed-bb1d-28ca6d8faf88';
const config = readApiConfig({
  DATABASE_URL: 'postgres://zkzok_app:x@127.0.0.1:5432/zkzok',
  REDIS_URL: 'redis://127.0.0.1:6379',
  LOG_LEVEL: 'silent',
  APP_URL: 'http://127.0.0.1:4320',
  AUTH_SECRET: 'test-only-secret-with-at-least-32-characters',
  SMTP_URL: 'smtp://127.0.0.1:1025',
  STOREFRONT_API_TOKEN: TOKEN,
});

/** An empty priced cart. */
const EMPTY_CART = {
  lines: [],
  itemCount: 0,
  subtotal: { amountMinor: 0, currency: 'JOD' },
  storeCurrency: 'JOD',
  note: null,
  noteEnabled: true,
  freeShipping: null,
};

/**
 * Builds the server with fake cart services, and a write limit of 2.
 *
 * @returns The server and the fakes.
 */
function buildCheckoutServer() {
  const cart = {
    readCart: vi.fn(() => Promise.resolve(EMPTY_CART)),
    addCartLine: vi.fn((_storeId: string, _token: string | null, input: { variantId: string }) =>
      input.variantId === VARIANT
        ? Promise.resolve({
            token: 'new-token',
            added: { variantId: VARIANT, quantity: 1, adjusted: false },
            cart: EMPTY_CART,
          })
        : Promise.reject(new CartError('NOT_FOUND', 'variantId')),
    ),
    updateCartLineQuantity: vi.fn(() => Promise.reject(new CartError('OUT_OF_STOCK', 'variantId'))),
    saveCartNote: vi.fn(() => Promise.reject(new CartError('VALIDATION', 'note'))),
    listCartShippingRates: vi.fn(() => Promise.resolve({ shipsThere: false, rates: [] })),
    saveCartCheckoutContact: vi.fn(() => Promise.resolve(true)),
    restoreCartFromReminder: vi.fn((_storeId: string, token: string) =>
      Promise.resolve(token === CART_TOKEN ? { cartToken: 'b'.repeat(43), itemCount: 2 } : null),
    ),
    applyCartReminderOptOut: vi.fn(() => Promise.resolve(true)),
  } satisfies CartServices;
  const orders = {
    calculateCheckoutQuote: vi.fn(() => Promise.resolve({ blocked: null, rates: [] })),
    createOrder: vi.fn(() =>
      Promise.resolve({
        orderId: 'order-1',
        number: 1001,
        status: 'unconfirmed',
        trackingToken: ORDER_TOKEN,
        confirmation: { recipientMask: '+962•••••0000', delivered: true },
      }),
    ),
    readOrderByTrackingToken: vi.fn((_storeId: string, token: string) =>
      token === ORDER_TOKEN
        ? Promise.resolve({ number: 1001, status: 'confirmed' })
        : Promise.reject(new OrderError('NOT_FOUND')),
    ),
    sendOrderConfirmationCode: vi.fn(() => Promise.reject(new OrderError('TOO_SOON'))),
    confirmOrderWithCode: vi.fn(() => Promise.reject(new OrderError('CODE_INVALID'))),
    moveOrderToCashOnDelivery: vi.fn((_storeId: string, token: string) =>
      token === ORDER_TOKEN
        ? Promise.resolve({ codeSent: true })
        : Promise.reject(new OrderError('INVALID_STATE')),
    ),
  } as unknown as OrderServices;
  const account = {
    sendCustomerSignInCode: vi.fn(() =>
      Promise.resolve({
        channel: 'email',
        recipientMask: 'r•••@example.com',
        resendAt: new Date(),
      }),
    ),
    confirmCustomerSignIn: vi.fn((_storeId: string, input: { code: string }) =>
      input.code === '123456'
        ? Promise.resolve({ token: SESSION, expiresAt: new Date(), persistent: true })
        : Promise.reject(new CustomerError('CODE_INVALID')),
    ),
    readCustomerSession: vi.fn((_storeId: string, token: string) =>
      Promise.resolve(token === SESSION ? CUSTOMER : null),
    ),
    revokeCustomerSession: vi.fn(() => Promise.resolve()),
    readOwnCustomer: vi.fn((_storeId: string, token: string) =>
      token === SESSION
        ? Promise.resolve({ id: CUSTOMER, firstName: 'Rana' })
        : Promise.reject(new CustomerError('FORBIDDEN')),
    ),
    saveOwnCustomerDetails: vi.fn(() =>
      Promise.reject(new CustomerError('VALIDATION', 'firstName')),
    ),
    saveOwnCustomerAddress: vi.fn(() => Promise.resolve({ id: CUSTOMER, addresses: [] })),
    deleteOwnCustomerAddress: vi.fn(() => Promise.reject(new CustomerError('NOT_FOUND'))),
    listCustomerOrders: vi.fn(() => Promise.resolve({ items: [], page: 2, pageCount: 1 })),
    readCustomerOrder: vi.fn(() => Promise.reject(new OrderError('NOT_FOUND'))),
    requestCustomerOrderReturn: vi.fn(() => Promise.resolve({ number: 1001, returns: [] })),
  } as unknown as AccountServices;
  const used = new Map<string, number>();
  const consumeRateLimit = vi.fn((key: string) => {
    const count = (used.get(key) ?? 0) + 1;
    used.set(key, count);
    return Promise.resolve({ allowed: count <= 2, retryAfter: 30 });
  });
  const app = buildServer({
    config,
    probes: {},
    checkout: { token: TOKEN, cart, orders, account, consumeRateLimit },
  });
  return { app, cart, orders, account, consumeRateLimit };
}

const AUTH = { authorization: `Bearer ${TOKEN}` };

describe('the checkout routes', () => {
  it('refuses a request without the Worker’s token, before any service', async () => {
    const { app, cart } = buildCheckoutServer();
    const response = await app.inject({ url: `/checkout/v1/stores/${STORE}/cart` });
    expect(response.statusCode).toBe(401);
    expect(cart.readCart).not.toHaveBeenCalled();
  });

  it('reads the cart with its token, language and market, never cached', async () => {
    const { app, cart } = buildCheckoutServer();
    const response = await app.inject({
      url: `/checkout/v1/stores/${STORE}/cart?locale=en&market=SA`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual(EMPTY_CART);
    expect(cart.readCart).toHaveBeenCalledWith(STORE, CART_TOKEN, { locale: 'en', market: 'SA' });
  });

  it('adds a line, answering the new token once, and maps refusals to statuses', async () => {
    const { app } = buildCheckoutServer();
    const added = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/lines`,
      headers: AUTH,
      payload: { variantId: VARIANT, quantity: 1 },
    });
    expect(added.statusCode).toBe(200);
    expect(added.json()).toMatchObject({ token: 'new-token', added: { quantity: 1 } });
    const missing = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/lines`,
      headers: { ...AUTH, 'x-client-address': '203.0.113.9' },
      payload: { variantId: STORE, quantity: 1 },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: { code: 'not_found', field: 'variantId' } });
    const sold = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/lines/${VARIANT}`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '203.0.113.10' },
      payload: { quantity: 2 },
    });
    expect(sold.statusCode).toBe(409);
    expect(sold.json()).toEqual({ error: { code: 'out_of_stock', field: 'variantId' } });
    const note = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/note`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '203.0.113.11' },
      payload: { note: 'x' },
    });
    expect(note.statusCode).toBe(400);
    expect(note.json()).toEqual({ error: { code: 'validation', field: 'note' } });
  });

  it('refuses a change without a cart token, and a malformed body', async () => {
    const { app, cart } = buildCheckoutServer();
    const noToken = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/note`,
      headers: AUTH,
      payload: { note: 'x' },
    });
    expect(noToken.statusCode).toBe(404);
    const malformed = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/lines/${VARIANT}`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN },
      payload: { quantity: 'many' },
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: { code: 'validation', field: 'quantity' } });
    expect(cart.updateCartLineQuantity).not.toHaveBeenCalled();
  });

  it('limits writes per store and shopper address, and refuses large bodies', async () => {
    const { app, consumeRateLimit } = buildCheckoutServer();
    const add = () =>
      app.inject({
        method: 'POST',
        url: `/checkout/v1/stores/${STORE}/cart/lines`,
        headers: { ...AUTH, 'x-client-address': '198.51.100.7' },
        payload: { variantId: VARIANT, quantity: 1 },
      });
    expect((await add()).statusCode).toBe(200);
    expect((await add()).statusCode).toBe(200);
    const limited = await add();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBe('30');
    expect(consumeRateLimit).toHaveBeenCalledWith(
      `checkout-write:${STORE}:198.51.100.7`,
      expect.objectContaining({ max: 120 }),
    );
    const large = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/note`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '192.0.2.1' },
      payload: { note: 'x'.repeat(20_000) },
    });
    expect(large.statusCode).toBe(413);
  });

  it('keeps the checkout’s contact, brings a cart back from its reminder, and stops reminders (P4-10)', async () => {
    const { app, cart } = buildCheckoutServer();
    const saved = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/contact?locale=en&market=JO`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '198.51.100.9' },
      payload: { email: 'rana@example.com', phone: null, firstName: 'Rana' },
    });
    expect(saved.json()).toEqual({ saved: true });
    expect(cart.saveCartCheckoutContact).toHaveBeenCalledWith(
      STORE,
      CART_TOKEN,
      { email: 'rana@example.com', phone: null, firstName: 'Rana' },
      { locale: 'en', market: 'JO' },
    );
    const noCart = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/cart/contact`,
      headers: { ...AUTH, 'x-client-address': '198.51.100.1' },
      payload: { email: 'rana@example.com' },
    });
    expect(noCart.statusCode).toBe(404);
    const restored = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/recover`,
      headers: { ...AUTH, 'x-client-address': '198.51.100.2' },
      payload: { token: CART_TOKEN },
    });
    expect(restored.json()).toEqual({ cartToken: 'b'.repeat(43), itemCount: 2 });
    expect(restored.headers['cache-control']).toBe('no-store');
    const unknown = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/recover`,
      headers: { ...AUTH, 'x-client-address': '198.51.100.3' },
      payload: { token: 'x'.repeat(43) },
    });
    expect(unknown.statusCode).toBe(404);
    const stopped = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/unsubscribe`,
      headers: { ...AUTH, 'x-client-address': '198.51.100.4' },
      payload: { token: CART_TOKEN },
    });
    expect(stopped.json()).toEqual({ stopped: true });
    const long = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/cart/unsubscribe`,
      headers: { ...AUTH, 'x-client-address': '198.51.100.5' },
      payload: { token: 'x'.repeat(65) },
    });
    expect(long.statusCode).toBe(400);
  });

  it('estimates shipping for a country and governorate', async () => {
    const { app, cart } = buildCheckoutServer();
    const response = await app.inject({
      url: `/checkout/v1/stores/${STORE}/cart/shipping-estimate?country=JO&region=JO-AM&market=JO`,
      headers: AUTH,
    });
    expect(response.statusCode).toBe(200);
    expect(cart.listCartShippingRates).toHaveBeenCalledWith(
      STORE,
      null,
      { country: 'JO', region: 'JO-AM' },
      { market: 'JO' },
    );
  });
});

describe('the order routes (P4-05b)', () => {
  /** A valid order body. */
  const ORDER = {
    idempotencyKey: 'same-checkout-page',
    email: 'ahmad@example.com',
    phone: '+962790000000',
    firstName: 'Ahmad',
    lastName: 'Saleh',
    address1: 'Rainbow St 12',
    city: 'Amman',
    region: 'JO-AM',
    country: 'JO',
    rateId: STORE,
    paymentMethod: 'cod',
    marketingConsent: true,
  };

  it('quotes the checkout for a destination and choices', async () => {
    const { app, orders } = buildCheckoutServer();
    const response = await app.inject({
      url: `/checkout/v1/stores/${STORE}/checkout?country=JO&region=JO-AM&paymentMethod=cod&locale=en`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(orders.calculateCheckoutQuote).toHaveBeenCalledWith(
      STORE,
      CART_TOKEN,
      { country: 'JO', region: 'JO-AM', rateId: null, paymentMethod: 'cod' },
      { locale: 'en' },
    );
  });

  it('places an order (201), and limits orders per store and shopper address', async () => {
    const { app, orders } = buildCheckoutServer();
    const headers = { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '203.0.113.20' };
    const placed = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/orders?locale=ar`,
      headers,
      payload: ORDER,
    });
    expect(placed.statusCode).toBe(201);
    expect(placed.json()).toMatchObject({ number: 1001, trackingToken: ORDER_TOKEN });
    expect(orders.createOrder).toHaveBeenCalledWith(
      STORE,
      CART_TOKEN,
      { ...ORDER, customerToken: null },
      { locale: 'ar' },
    );
    const malformed = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/orders`,
      headers: { ...AUTH, 'x-client-address': '203.0.113.21' },
      payload: { ...ORDER, paymentMethod: 'crypto' },
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: { code: 'validation', field: 'paymentMethod' } });
    await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/orders`,
      headers,
      payload: ORDER,
    });
    const limited = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/orders`,
      headers,
      payload: ORDER,
    });
    expect(limited.statusCode).toBe(429);
  });

  it('reads an order by the token in its header only, and maps code refusals', async () => {
    const { app } = buildCheckoutServer();
    const read = await app.inject({
      url: `/checkout/v1/stores/${STORE}/order`,
      headers: { ...AUTH, 'x-order-token': ORDER_TOKEN },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ number: 1001, status: 'confirmed' });
    const missing = await app.inject({ url: `/checkout/v1/stores/${STORE}/order`, headers: AUTH });
    expect(missing.statusCode).toBe(404);
    const tooSoon = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/order/code`,
      headers: { ...AUTH, 'x-order-token': ORDER_TOKEN, 'x-client-address': '203.0.113.30' },
      payload: { channel: 'sms' },
    });
    expect(tooSoon.statusCode).toBe(429);
    expect(tooSoon.json()).toEqual({ error: { code: 'too_soon' } });
    const wrong = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/order/confirm`,
      headers: { ...AUTH, 'x-order-token': ORDER_TOKEN, 'x-client-address': '203.0.113.31' },
      payload: { code: '123456' },
    });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toEqual({ error: { code: 'code_invalid' } });
    // A card order that did not go through, paid on delivery instead (P5-05).
    const switched = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/order/cash-on-delivery`,
      headers: { ...AUTH, 'x-order-token': ORDER_TOKEN, 'x-client-address': '203.0.113.32' },
    });
    expect(switched.json()).toEqual({ codeSent: true });
    const refused = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/order/cash-on-delivery`,
      headers: { ...AUTH, 'x-order-token': 'z'.repeat(43), 'x-client-address': '203.0.113.32' },
    });
    expect(refused.statusCode).toBe(409);
  });

  it('drops any amount sent with an order, and limits code tries per address (P4-12)', async () => {
    const { app, orders, consumeRateLimit } = buildCheckoutServer();
    await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/orders`,
      headers: { ...AUTH, 'x-cart-token': CART_TOKEN, 'x-client-address': '203.0.113.40' },
      payload: {
        ...ORDER,
        total: 1,
        subtotal: 1,
        price: 1,
        currency: 'USD',
        lines: [{ variantId: VARIANT, quantity: 1, price: 1 }],
        shippingAmount: 0,
      },
    });
    expect(orders.createOrder).toHaveBeenCalledWith(
      STORE,
      CART_TOKEN,
      { ...ORDER, customerToken: null },
      {},
    );
    const confirm = () =>
      app.inject({
        method: 'POST',
        url: `/checkout/v1/stores/${STORE}/order/confirm`,
        headers: { ...AUTH, 'x-order-token': ORDER_TOKEN, 'x-client-address': '203.0.113.41' },
        payload: { code: '000000' },
      });
    expect((await confirm()).statusCode).toBe(422);
    expect((await confirm()).statusCode).toBe(422);
    expect((await confirm()).statusCode).toBe(429);
    expect(consumeRateLimit).toHaveBeenCalledWith(
      expect.stringMatching(/^checkout-code:.*203\.0\.113\.41/u),
      { window: 600, max: 20 },
    );
  });
});

describe('the account routes (P4-08c)', () => {
  const SESSION_HEADERS = { ...AUTH, 'x-customer-token': SESSION };

  it('sends a code and signs in (201), mapping a wrong code to 422', async () => {
    const { app, account } = buildCheckoutServer();
    const sent = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/account/code`,
      headers: AUTH,
      payload: { contact: 'rana@example.com', locale: 'ar' },
    });
    expect(sent.statusCode).toBe(200);
    expect(account.sendCustomerSignInCode).toHaveBeenCalledWith(STORE, {
      contact: 'rana@example.com',
      locale: 'ar',
    });
    const wrong = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/account/session`,
      headers: { ...AUTH, 'x-client-address': '203.0.113.20' },
      payload: { contact: 'rana@example.com', code: '000000' },
    });
    expect(wrong.statusCode).toBe(422);
    expect(wrong.json()).toEqual({ error: { code: 'code_invalid' } });
    const signed = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/account/session`,
      headers: { ...AUTH, 'x-client-address': '203.0.113.21' },
      payload: { contact: 'rana@example.com', code: '123456', remember: true },
    });
    expect(signed.statusCode).toBe(201);
    expect(signed.json()).toMatchObject({ token: SESSION, persistent: true });
    expect(signed.headers['cache-control']).toBe('no-store');
  });

  it('reads the session customer from its header only; without it, signed out', async () => {
    const { app, account } = buildCheckoutServer();
    const me = await app.inject({
      url: `/checkout/v1/stores/${STORE}/account`,
      headers: SESSION_HEADERS,
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ id: CUSTOMER, firstName: 'Rana' });
    const out = await app.inject({
      url: `/checkout/v1/stores/${STORE}/account?token=${SESSION}`,
      headers: AUTH,
    });
    expect(out.statusCode).toBe(401);
    expect(out.json()).toEqual({ error: { code: 'signed_out' } });
    const orders = await app.inject({
      url: `/checkout/v1/stores/${STORE}/account/orders?page=2`,
      headers: AUTH,
    });
    expect(orders.statusCode).toBe(401);
    expect(account.listCustomerOrders).not.toHaveBeenCalled();
  });

  it("lists and reads the session customer's orders, and asks for a return", async () => {
    const { app, account } = buildCheckoutServer();
    const list = await app.inject({
      url: `/checkout/v1/stores/${STORE}/account/orders?page=2`,
      headers: SESSION_HEADERS,
    });
    expect(list.statusCode).toBe(200);
    expect(account.listCustomerOrders).toHaveBeenCalledWith(STORE, CUSTOMER, 2);
    const missing = await app.inject({
      url: `/checkout/v1/stores/${STORE}/account/orders/abc`,
      headers: SESSION_HEADERS,
    });
    expect(missing.statusCode).toBe(404);
    expect(account.readCustomerOrder).toHaveBeenCalledWith(STORE, CUSTOMER, 0);
    const asked = await app.inject({
      method: 'POST',
      url: `/checkout/v1/stores/${STORE}/account/orders/1001/returns`,
      headers: { ...SESSION_HEADERS, 'x-client-address': '203.0.113.22' },
      payload: { lines: [{ orderLineId: CUSTOMER, quantity: 1 }], reason: 'Too small' },
    });
    expect(asked.statusCode).toBe(201);
    expect(account.requestCustomerOrderReturn).toHaveBeenCalledWith(STORE, CUSTOMER, 1001, {
      lines: [{ orderLineId: CUSTOMER, quantity: 1 }],
      reason: 'Too small',
    });
  });

  it('maps refusals of details and addresses, and signs out with 204', async () => {
    const { app, account } = buildCheckoutServer();
    const details = await app.inject({
      method: 'PUT',
      url: `/checkout/v1/stores/${STORE}/account`,
      headers: SESSION_HEADERS,
      payload: { firstName: '' },
    });
    expect(details.statusCode).toBe(400);
    expect(details.json()).toEqual({ error: { code: 'validation', field: 'firstName' } });
    const gone = await app.inject({
      method: 'DELETE',
      url: `/checkout/v1/stores/${STORE}/account/addresses/${CUSTOMER}`,
      headers: { ...SESSION_HEADERS, 'x-client-address': '203.0.113.23' },
    });
    expect(gone.statusCode).toBe(404);
    const out = await app.inject({
      method: 'DELETE',
      url: `/checkout/v1/stores/${STORE}/account/session`,
      headers: { ...SESSION_HEADERS, 'x-client-address': '203.0.113.24' },
    });
    expect(out.statusCode).toBe(204);
    expect(account.revokeCustomerSession).toHaveBeenCalledWith(STORE, SESSION);
  });
});
