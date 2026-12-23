// The storefront's cart (docs/tasks/P4-04-cart.md, P4-04b): forms that work without
// JavaScript and go back to the cart page; the drawer for the island; the cart's cookies; the
// shipping estimate; a cross-site post refused; cart pages never kept in the page cache.
import { beforeEach, describe, expect, it } from 'vitest';
import { buildCartCookies, isCartPath, readCartDestination } from '../src/cart.ts';
import { STORE_ID } from './fake-hosts.ts';
import { SHOP, createFakeShopClient } from './fake-shop.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  fakeCarts,
} from './fake-platform-api.ts';

const store = buildFakeStore(STORE_ID, 'Urban Threads');
const api = createFakePlatformApi({
  [STORE_ID]: {
    store,
    products: [
      buildFakeProduct('linen-shirt', 'قميص كتان', 25_000),
      buildFakeProduct('sold-out', 'نفد', 1_000),
    ],
    collections: [],
  },
});
const { send, postForm } = createFakeShopClient(api);

/**
 * Reads the cart's token from an answer's cookies.
 *
 * @param response - The answer.
 * @returns The `cart=…` pair for the next request's Cookie header.
 */
function readCartCookie(response: Response): string {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith('cart='));
  return cookie?.split(';')[0] ?? '';
}

beforeEach(() => {
  fakeCarts.clear();
});

describe('the cart’s helpers', () => {
  it('knows the cart’s paths in every language', () => {
    expect(['/cart', '/en/cart', '/cart/add', '/en/cart/change'].every(isCartPath)).toBe(true);
    expect(['/carts', '/products/cart', '/cart/add/x'].some(isCartPath)).toBe(false);
  });

  it('keeps the token in an HttpOnly cookie and the count where a script reads it', () => {
    const [token, count] = buildCartCookies('t'.repeat(43), 3, true);
    expect(token).toBe(
      `cart=${'t'.repeat(43)}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax; Secure`,
    );
    expect(count).toBe('cart_count=3; Path=/; Max-Age=2592000; SameSite=Lax; Secure');
    expect(buildCartCookies(null, 0, false)).toEqual([
      'cart_count=0; Path=/; Max-Age=2592000; SameSite=Lax',
    ]);
  });

  it('reads an estimate’s destination among the store’s markets and governorates', () => {
    const read = (value: string) =>
      readCartDestination(new URL(`${SHOP}/cart?destination=${value}`), {
        ...store,
        locked: false,
      });
    expect(read('JO')).toEqual({ country: 'JO', region: null });
    expect(read('jo-am')).toEqual({ country: 'JO', region: 'JO-AM' });
    expect(read('EG')).toBeNull();
    expect(read('JO-ZZ')).toBeNull();
  });
});

describe('the cart’s forms and page', () => {
  it('adds without JavaScript, going to the cart page with the cart’s cookies', async () => {
    const added = await postForm('/cart/add', { variant_id: 'v-linen-shirt', quantity: '2' });
    expect(added.status).toBe(303);
    expect(added.headers.get('Location')).toBe('/cart');
    expect(added.headers.get('Cache-Control')).toBe('no-store');
    const cookies = added.headers.getSetCookie();
    expect(cookies.some((value) => /^cart=fake-cart-token-\d+; HttpOnly;/u.test(value))).toBe(true);
    expect(cookies).toContain('cart_count=2; Path=/; Max-Age=2592000; SameSite=Lax; Secure');

    const page = await send('/cart', { headers: { Cookie: readCartCookie(added) } });
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    expect(page.headers.get('X-Store-Cache')).toBe('bypass');
    const html = await page.text();
    expect(html).toContain('سلتك');
    expect(html).toContain('قميص كتان');
    expect(html).toContain('50.000');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('answers the drawer to the island, with the cart’s units', async () => {
    const drawer = await postForm(
      '/cart/add',
      { variant_id: 'v-linen-shirt', quantity: '1' },
      { 'X-Cart-View': 'drawer' },
    );
    expect(drawer.status).toBe(200);
    expect(drawer.headers.get('X-Cart-Count')).toBe('1');
    const html = await drawer.text();
    expect(html).toContain('أُضيف');
    expect(html).toContain('قميص كتان · أزرق');
    expect(html).not.toContain('<html');
  });

  it('changes and removes a line, and says why a change was refused', async () => {
    const added = await postForm('/cart/add', { variant_id: 'v-linen-shirt', quantity: '1' });
    const cookie = { Cookie: readCartCookie(added) };
    const changed = await postForm(
      '/cart/change',
      { variant_id: 'v-linen-shirt', quantity: '3' },
      cookie,
    );
    expect(changed.headers.getSetCookie()).toContain(
      'cart_count=3; Path=/; Max-Age=2592000; SameSite=Lax; Secure',
    );
    const removed = await postForm(
      '/cart/change',
      { variant_id: 'v-linen-shirt', quantity: '0' },
      cookie,
    );
    expect(removed.headers.getSetCookie()).toContain(
      'cart_count=0; Path=/; Max-Age=2592000; SameSite=Lax; Secure',
    );
    const sold = await postForm('/cart/add', { variant_id: 'v-sold-out', quantity: '1' }, cookie);
    expect(sold.headers.get('Location')).toBe('/cart?notice=out_of_stock');
    const unknown = await postForm('/cart/add', { variant_id: 'v-nothing', quantity: '1' }, cookie);
    expect(unknown.headers.get('Location')).toBe('/cart?notice=not_found');
    const notice = await (await send('/cart?notice=out_of_stock', { headers: cookie })).text();
    expect(notice).toContain('لا وحدات أخرى متاحة');
  });

  it('estimates shipping for a governorate on the cart page', async () => {
    const added = await postForm('/en/cart/add', { variant_id: 'v-linen-shirt', quantity: '1' });
    expect(added.headers.get('Location')).toBe('/en/cart');
    const html = await (
      await send('/en/cart?destination=JO-AM', { headers: { Cookie: readCartCookie(added) } })
    ).text();
    expect(html).toContain('Standard');
    expect(html).toContain('Express');
    expect(html).toMatch(/<option value="JO-AM" selected>/u);
  });

  it('refuses a post from another site, and has no page at a form’s path', async () => {
    const cross = await send('/cart/add', {
      method: 'POST',
      body: new URLSearchParams({ variant_id: 'v-linen-shirt', quantity: '1' }),
      headers: {
        Origin: 'https://evil.example',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
    expect(cross.status).toBe(403);
    expect(fakeCarts.size).toBe(0);
    expect((await send('/cart/add')).status).toBe(404);
    expect((await send('/orders/x', { method: 'POST' })).status).toBe(405);
  });
});
