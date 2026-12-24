// The shopper's account in the store (docs/tasks/P4-08-customers.md, P4-08c2): its paths,
// signing in with a code (a wrong one shown again, the right one sets an HttpOnly cookie
// and goes back), every other page asking to sign in first, the overview, orders, an order's
// return request, the addresses' form, signing out, the checkout filled from the default
// address, nothing cached and no post from another site.
import { beforeEach, describe, expect, it } from 'vitest';
import { isAccountPath } from '../src/account.ts';
import { readStorefrontRoute } from '../src/routes.ts';
import { LINE_ID, SESSION, buildFakeCustomer, fakeCustomer, fakeReturns } from './fake-account.ts';
import { STORE_ID } from './fake-hosts.ts';
import {
  buildFakeProduct,
  buildFakeStore,
  createFakePlatformApi,
  fakeCarts,
} from './fake-platform-api.ts';
import { SHOP, createFakeShopClient } from './fake-shop.ts';

const store = buildFakeStore(STORE_ID, 'Urban Threads');
const api = createFakePlatformApi({
  [STORE_ID]: {
    store,
    products: [buildFakeProduct('linen-shirt', 'قميص كتان', 25_000)],
    collections: [],
  },
});
const { send, postForm } = createFakeShopClient(api);

/** The signed-in shopper's cookie. */
const SIGNED_IN = { Cookie: `customer_session=${SESSION}` };

beforeEach(() => {
  fakeCustomer.value = buildFakeCustomer();
  fakeReturns.length = 0;
  fakeCarts.clear();
});

describe('the account’s paths', () => {
  it('reads each page and form, and nothing else', () => {
    const languages = { locales: ['ar', 'en'] as const, defaultLocale: 'ar' as const };
    expect(readStorefrontRoute('/account', languages)).toMatchObject({
      page: 'account',
      accountView: 'overview',
    });
    expect(readStorefrontRoute('/en/account/orders/1001/return', languages)).toMatchObject({
      locale: 'en',
      page: 'account',
      accountView: 'order',
      handle: '1001',
      accountAction: 'return',
    });
    expect(readStorefrontRoute(`/account/addresses/${LINE_ID}/delete`, languages)).toMatchObject({
      accountView: 'addresses',
      handle: LINE_ID,
      accountAction: 'delete',
    });
    for (const path of ['/account/orders/abc', '/account/addresses/x/delete', '/account/x']) {
      expect(readStorefrontRoute(path, languages).page).toBe('404');
    }
    expect(['/account', '/en/account/orders/7', '/account/login'].every(isAccountPath)).toBe(true);
    expect(isAccountPath('/accounts')).toBe(false);
  });
});

describe('signing in', () => {
  it('sends a code, refuses a wrong one, and signs in with the right one', async () => {
    const page = await send('/account/login');
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    const html = await page.text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('name="contact"');
    const sent = await postForm('/account/login', {
      contact: 'rana@example.com',
      remember: 'on',
      intent: 'send',
      return_to: '/account',
    });
    expect(sent.status).toBe(200);
    const codePage = await sent.text();
    expect(codePage).toContain('name="code"');
    expect(codePage).toContain('r•••@example.com');
    const wrong = await postForm('/account/login', {
      contact: 'rana@example.com',
      code: '000000',
      intent: 'verify',
    });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('role="alert"');
    const right = await postForm('/account/login', {
      contact: 'rana@example.com',
      code: '123456',
      remember: 'on',
      intent: 'verify',
      return_to: '/checkout',
    });
    expect(right.status).toBe(303);
    expect(right.headers.get('Location')).toBe('/checkout');
    const cookie = right.headers
      .getSetCookie()
      .find((value) => value.startsWith('customer_session='));
    expect(cookie).toMatch(
      /^customer_session=s{43}; HttpOnly; Path=\/; SameSite=Lax; Secure; Max-Age=\d+$/u,
    );
  });

  it('asks for the code already sent, and never goes back to another site', async () => {
    const soon = await postForm('/account/login', {
      contact: 'too-soon@example.com',
      intent: 'send',
    });
    expect(soon.status).toBe(422);
    expect(await soon.text()).toContain('name="code"');
    const away = await postForm('/account/login', {
      contact: 'rana@example.com',
      code: '123456',
      intent: 'verify',
      return_to: '//evil.example/x',
    });
    expect(away.headers.get('Location')).toBe('/account?notice=signed_in');
    // Not kept: a cookie for the browser's session only.
    expect(away.headers.getSetCookie().join()).not.toContain('Max-Age');
  });

  it('sends a signed-out shopper to sign in first, coming back after', async () => {
    const out = await send('/account/orders?page=1');
    expect(out.status).toBe(303);
    expect(out.headers.get('Location')).toBe(
      `/account/login?return_to=${encodeURIComponent('/account/orders?page=1')}`,
    );
    const stale = await send('/account', {
      headers: { Cookie: `customer_session=${'x'.repeat(43)}` },
    });
    expect(stale.status).toBe(303);
    expect(stale.headers.getSetCookie().join()).toContain('customer_session=; HttpOnly');
    const signedIn = await send('/account/login', { headers: SIGNED_IN });
    expect(signedIn.headers.get('Location')).toBe('/account');
  });

  it('refuses an account form posted from another site', async () => {
    const response = await send('/account/logout', {
      method: 'POST',
      headers: { ...SIGNED_IN, Origin: 'https://evil.example' },
    });
    expect(response.status).toBe(403);
  });
});

describe('the signed-in shopper', () => {
  it('sees the overview with their recent order, and saves their details', async () => {
    const page = await send('/account?notice=signed_in', { headers: SIGNED_IN });
    expect(page.status).toBe(200);
    expect(page.headers.get('Cache-Control')).toBe('no-store');
    const html = await page.text();
    expect(html).toMatch(/أهلًا\W*Rana/u);
    expect(html).toContain('href="/account/orders/1001"');
    expect(html).toContain('aria-current="page" href="/account"');
    expect(html).toContain('role="status"');
    const refused = await postForm('/account/profile', { first_name: '' }, SIGNED_IN);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('aria-invalid="true"');
    const saved = await postForm(
      '/account/profile',
      { first_name: 'Lina', marketing: 'on' },
      SIGNED_IN,
    );
    expect(saved.headers.get('Location')).toBe('/account?notice=profile_saved');
    expect(fakeCustomer.value).toMatchObject({ firstName: 'Lina', marketingConsent: true });
  });

  it('lists their orders and asks for a return of one unit', async () => {
    const list = await (await send('/en/account/orders', { headers: SIGNED_IN })).text();
    expect(list).toContain('Order #1001');
    expect(list).toContain('Shipped');
    const order = await (await send('/en/account/orders/1001', { headers: SIGNED_IN })).text();
    expect(order).toContain(`name="quantity_${LINE_ID}"`);
    expect(order).toContain('Aramex');
    const empty = await postForm(
      '/en/account/orders/1001/return',
      { [`quantity_${LINE_ID}`]: '0', reason: 'size' },
      SIGNED_IN,
    );
    expect(empty.status).toBe(422);
    const asked = await postForm(
      '/en/account/orders/1001/return',
      { [`quantity_${LINE_ID}`]: '1', reason: 'size', note: 'Too tight' },
      SIGNED_IN,
    );
    expect(asked.headers.get('Location')).toBe('/en/account/orders/1001?notice=return_requested');
    expect(fakeReturns).toEqual([
      { lines: [{ orderLineId: LINE_ID, quantity: 1 }], reason: 'Wrong size', note: 'Too tight' },
    ]);
    const after = await (
      await send('/en/account/orders/1001?notice=return_requested', { headers: SIGNED_IN })
    ).text();
    expect(after).toContain('R-1001');
    expect((await send('/account/orders/9', { headers: SIGNED_IN })).status).toBe(404);
  });

  it('adds an address, shows a refusal on its field, edits and deletes it', async () => {
    const empty = await (await send('/account/addresses', { headers: SIGNED_IN })).text();
    // No address yet: the form is open, with their name.
    expect(empty).toContain('name="address1"');
    expect(empty).toContain('value="Rana"');
    const fields = {
      first_name: 'Rana',
      last_name: 'Saleh',
      address1: 'University St 4',
      city: 'Irbid',
      region: 'JO-IR',
      country: 'JO',
      is_default: 'on',
    };
    const refused = await postForm(
      '/account/addresses/save',
      { ...fields, address1: '' },
      SIGNED_IN,
    );
    expect(refused.status).toBe(422);
    expect(await refused.text()).toMatch(/id="address-address1"[^>]*aria-invalid="true"/u);
    const saved = await postForm('/account/addresses/save', fields, SIGNED_IN);
    expect(saved.headers.get('Location')).toBe('/account/addresses?notice=address_saved');
    const [address] = fakeCustomer.value.addresses;
    const list = await (await send('/account/addresses', { headers: SIGNED_IN })).text();
    expect(list).toContain('University St 4');
    expect(list).toContain(`/account/addresses/${address?.id ?? ''}/delete`);
    const gone = await postForm(`/account/addresses/${address?.id ?? ''}/delete`, {}, SIGNED_IN);
    expect(gone.headers.get('Location')).toBe('/account/addresses?notice=address_deleted');
    expect(fakeCustomer.value.addresses).toEqual([]);
  });

  it('fills the checkout from the default address, and signs out', async () => {
    fakeCustomer.value.addresses = [
      {
        id: LINE_ID,
        label: 'Home',
        isDefault: true,
        address: {
          firstName: 'Rana',
          lastName: 'Saleh',
          company: null,
          address1: 'University St 4',
          address2: null,
          city: 'Irbid',
          region: 'JO-IR',
          postalCode: null,
          country: 'JO',
          phone: '+962790000001',
        },
      },
    ];
    const added = await postForm('/cart/add', { variant_id: 'v-linen-shirt', quantity: '1' });
    const cart =
      added.headers
        .getSetCookie()
        .find((value) => value.startsWith('cart='))
        ?.split(';')[0] ?? '';
    const checkout = await (
      await send('/checkout', { headers: { Cookie: `${cart}; customer_session=${SESSION}` } })
    ).text();
    expect(checkout).toContain('value="University St 4"');
    expect(checkout).toContain('value="rana@example.com"');
    expect(checkout).not.toContain('/account/login?return_to=');
    const out = await postForm('/account/logout', {}, SIGNED_IN);
    expect(out.headers.get('Location')).toBe('/');
    expect(out.headers.getSetCookie().join()).toContain('customer_session=; HttpOnly');
    const guest = await (await send('/checkout', { headers: { Cookie: cart } })).text();
    expect(guest).toContain(`/account/login?return_to=${encodeURIComponent('/checkout')}`);
    expect(SHOP).toBe('https://shop.example');
  });
});
