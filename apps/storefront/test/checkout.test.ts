// The storefront's checkout and order pages (docs/tasks/P4-05-checkout.md, P4-05b): the
// checkout form works without JavaScript (update, place), a refusal shows it again with the
// field marked, the order's page opens by its token only, its code forms go back to it saying
// how it went, nothing is cached, and the token never leaves for another site in a referrer.
import { beforeEach, describe, expect, it } from 'vitest';
import { isCheckoutPath } from '../src/checkout.ts';
import { readStorefrontRoute } from '../src/routes.ts';
import { STORE_ID } from './fake-hosts.ts';
import { createFakeShopClient } from './fake-shop.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  FAKE_REMINDER_TOKEN,
  fakeCarts,
  fakeCheckoutContacts,
  fakeOrders,
} from './fake-platform-api.ts';

const ORDER_TOKEN = 'o'.repeat(43);
const store = buildFakeStore(STORE_ID, 'Urban Threads');
const api = createFakePlatformApi({
  [STORE_ID]: {
    store,
    products: [buildFakeProduct('linen-shirt', 'قميص كتان', 25_000)],
    collections: [],
  },
});
const { send, postForm } = createFakeShopClient(api);

/**
 * Fills a cart with a shirt, as a shopper would.
 *
 * @returns The `cart=…` cookie.
 */
async function fillCart(): Promise<string> {
  const added = await postForm('/cart/add', { variant_id: 'v-linen-shirt', quantity: '1' });
  const cookie = added.headers.getSetCookie().find((value) => value.startsWith('cart='));
  return cookie?.split(';')[0] ?? '';
}

/** A checkout form's fields, filled. */
const FILLED = {
  key: 'page-key-0123456789',
  email: 'ahmad@example.com',
  first_name: 'Ahmad',
  last_name: 'Saleh',
  address1: 'Rainbow St 12',
  city: 'Amman',
  region: 'JO-AM',
  country: 'JO',
  phone: '+962 79 000 0000',
  rate_id: 'rate-standard',
  payment_method: 'cod',
  intent: 'place',
};

beforeEach(() => {
  fakeCarts.clear();
  fakeOrders.clear();
  fakeCheckoutContacts.length = 0;
});

describe('the checkout’s paths', () => {
  it('knows the checkout’s and an order’s paths, and only a token-shaped order', () => {
    const paths = [
      '/checkout',
      '/en/checkout',
      `/orders/${ORDER_TOKEN}`,
      `/orders/${ORDER_TOKEN}/confirm`,
    ];
    expect(paths.every(isCheckoutPath)).toBe(true);
    expect(['/checkouts', '/orders/short', `/orders/${ORDER_TOKEN}/x`].some(isCheckoutPath)).toBe(
      false,
    );
    const languages = { locales: ['ar', 'en'] as const, defaultLocale: 'ar' as const };
    expect(readStorefrontRoute(`/en/orders/${ORDER_TOKEN}/code`, languages)).toMatchObject({
      locale: 'en',
      page: 'order',
      handle: ORDER_TOKEN,
      orderAction: 'code',
    });
    expect(readStorefrontRoute('/orders/short', languages).page).toBe('404');
  });
});

describe('the checkout page', () => {
  it('sends an empty cart back to the cart, and opens the checkout from the cart', async () => {
    const empty = await send('/checkout');
    expect(empty.status).toBe(303);
    expect(empty.headers.get('Location')).toBe('/cart');
    const cookie = await fillCart();
    const cart = await (await send('/cart', { headers: { Cookie: cookie } })).text();
    expect(cart).toContain('href="/checkout"');
    const page = await send('/checkout', { headers: { Cookie: cookie } });
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(page.headers.get('Referrer-Policy')).toBe('same-origin');
    const html = await page.text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('Standard');
    expect(html).toMatch(/name="payment_method" value="cod" checked/u);
    // Its own small header: no store navigation.
    expect(html).toContain('class="checkout-header"');
    expect(html).not.toContain('class="header__');
    expect(html).toMatch(/name="key" value="[\w-]{16,64}"/u);
  });

  it('prices again on "update", keeping what was typed and the page’s key', async () => {
    const cookie = await fillCart();
    const updated = await postForm(
      '/checkout',
      { ...FILLED, intent: 'update', payment_method: 'bank_transfer' },
      { Cookie: cookie },
    );
    expect(updated.status).toBe(200);
    const html = await updated.text();
    expect(html).toContain('value="page-key-0123456789"');
    expect(html).toContain('value="Rainbow St 12"');
    expect(html).toMatch(/name="payment_method" value="bank_transfer" checked/u);
    expect(fakeOrders.size).toBe(0);
    // The contact typed is kept with the cart, for its reminder (P4-10).
    expect(fakeCheckoutContacts).toEqual([
      {
        email: 'ahmad@example.com',
        phone: '+962 79 000 0000',
        firstName: 'Ahmad',
        lastName: 'Saleh',
        locale: 'ar',
      },
    ]);
  });

  it('says the store is not taking orders when it reached its monthly limit', async () => {
    const cookie = await fillCart();
    const refused = await postForm(
      '/checkout',
      { ...FILLED, email: 'limit@example.com' },
      { Cookie: cookie },
    );
    expect(refused.status).toBe(422);
    const html = await refused.text();
    expect(html).toContain('role="alert"');
    expect(html).toContain('هذا المتجر لا يستقبل طلبات الآن. حاول لاحقًا.');
    expect(fakeOrders.size).toBe(0);
  });

  it('shows a refusal with its field marked, then places the order and empties the cart', async () => {
    const cookie = await fillCart();
    const refused = await postForm(
      '/checkout',
      { ...FILLED, phone: '0790000000' },
      { Cookie: cookie },
    );
    expect(refused.status).toBe(422);
    const html = await refused.text();
    expect(html).toContain('role="alert"');
    expect(html).toMatch(/id="checkout-phone"[^>]*aria-invalid="true"/u);
    expect(html).toContain('value="0790000000"');
    const placed = await postForm('/checkout', FILLED, { Cookie: cookie });
    expect(placed.status).toBe(303);
    const location = placed.headers.get('Location') ?? '';
    expect(location).toMatch(/^\/orders\/[\w-]{43}$/u);
    expect(placed.headers.getSetCookie()).toContain(
      'cart=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax; Secure',
    );
    expect(placed.headers.getSetCookie()).toContain(
      'cart_count=0; Path=/; Max-Age=2592000; SameSite=Lax; Secure',
    );
    // The same page's key answers the same order.
    await postForm('/checkout', FILLED, { Cookie: cookie });
    expect(fakeOrders.size).toBe(1);
  });

  it('refuses a post from another site', async () => {
    const cookie = await fillCart();
    const cross = await send('/checkout', {
      method: 'POST',
      body: new URLSearchParams(FILLED),
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
      },
    });
    expect(cross.status).toBe(403);
    expect(fakeOrders.size).toBe(0);
  });
});

describe('the order page', () => {
  /**
   * Places an order and returns its page's path.
   *
   * @param paymentMethod - How it is paid.
   * @returns The path.
   */
  async function placeFakeOrder(paymentMethod = 'cod'): Promise<string> {
    const cookie = await fillCart();
    const placed = await postForm(
      '/checkout',
      { ...FILLED, payment_method: paymentMethod, key: `page-key-${paymentMethod}-0123` },
      { Cookie: cookie },
    );
    return placed.headers.get('Location') ?? '';
  }

  it('asks for the code, refuses a wrong one, and confirms with the right one', async () => {
    const path = await placeFakeOrder();
    const page = await send(path);
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(page.headers.get('Referrer-Policy')).toBe('same-origin');
    const html = await page.text();
    expect(html).toContain(`action="${path}/confirm"`);
    expect(html).toContain('autocomplete="one-time-code"');
    const wrong = await postForm(`${path}/confirm`, { code: '000000' });
    expect(wrong.status).toBe(303);
    expect(wrong.headers.get('Location')).toBe(`${path}?notice=code_invalid`);
    const right = await postForm(`${path}/confirm`, { code: '123456' });
    expect(right.headers.get('Location')).toBe(`${path}?notice=confirmed`);
    const confirmed = await (await send(`${path}?notice=confirmed`)).text();
    expect(confirmed).toContain('notice--confirmed');
    expect(confirmed).not.toContain('autocomplete="one-time-code"');
  });

  it('says when a new code must wait, and shows a transfer’s whole details', async () => {
    const path = await placeFakeOrder();
    const resend = await postForm(`${path}/code`, { channel: 'sms' });
    expect(resend.headers.get('Location')).toBe(`${path}?notice=too_soon`);
    const transfer = await (await send(await placeFakeOrder('bank_transfer'))).text();
    expect(transfer).toContain('JO94CBJO0010000000000131000302');
    expect(transfer).toContain('URBAN');
  });

  it('answers 404 for a token that opens no order', async () => {
    const missing = await send(`/orders/${ORDER_TOKEN}`);
    expect(missing.status).toBe(404);
  });
});

describe('a cart reminder’s links (P4-10)', () => {
  it('brings the cart back into this browser and opens the checkout', async () => {
    const followed = await send(`/en/cart/recover/${FAKE_REMINDER_TOKEN}`);
    expect(followed.status).toBe(303);
    expect(followed.headers.get('location')).toBe('/en/checkout');
    expect(followed.headers.get('cache-control')).toBe('no-store');
    const cookies = followed.headers.getSetCookie();
    expect(cookies.find((value) => value.startsWith('cart='))).toMatch(
      /^cart=fake-restored-token-0+; HttpOnly; Path=\//u,
    );
    expect(cookies).toContainEqual(expect.stringMatching(/^cart_count=2;/u));
  });

  it('says a cart is gone for a link that opens none, and stops the reminders', async () => {
    const gone = await send(`/cart/recover/${'x'.repeat(43)}`);
    expect(gone.headers.get('location')).toBe('/cart?notice=reminder_expired');
    expect(gone.headers.getSetCookie()).toEqual([]);
    const stopped = await send(`/cart/unsubscribe/${FAKE_REMINDER_TOKEN}`);
    expect(stopped.headers.get('location')).toBe('/cart?notice=unsubscribed');
    const page = await send('/cart?notice=unsubscribed');
    expect(await page.text()).toContain('لن تصلك تذكيرات السلة من هذا المتجر بعد الآن.');
    // A malformed token is no link: the page is not found.
    expect((await send('/cart/recover/short')).status).toBe(404);
  });
});
