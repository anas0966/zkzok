// The shopper's account against the real test database (docs/tasks/P4-08-customers.md,
// P4-08c): a code by WhatsApp or email signs them in (once, five wrong tries at most, not
// before a minute for another), into the customer of their phone or a new one; the session
// reads only their own customer, orders and addresses; they ask for a return of shipped units;
// signing out ends the session; another store's session reaches nothing.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  SIGN_IN_CODE_ATTEMPTS,
  confirmCustomerSignIn,
  deleteOwnCustomerAddress,
  readCustomerSession,
  readOwnCustomer,
  revokeCustomerSession,
  saveOwnCustomerAddress,
  saveOwnCustomerDetails,
  sendCustomerSignInCode,
  type CustomerAccountDependencies,
} from '../src/modules/customers/index.ts';
import type {
  NotificationChannel,
  NotificationMessage,
} from '../src/modules/notifications/index.ts';
import {
  createOrder,
  createOrderFulfillment,
  listCustomerOrders,
  readCustomerOrder,
  requestCustomerOrderReturn,
  type StoreOrder,
} from '../src/modules/orders/index.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  placeShopConfirmedOrder,
  readShopOwner,
  type OrderShop,
  catchCustomerError,
} from './order-harness.ts';
import { client } from './store-harness.ts';

/** What the fake channels received. */
const received: NotificationMessage[] = [];

/**
 * A channel that keeps what it is given.
 *
 * @param name - The channel.
 * @returns The channel.
 */
function buildKeepingChannel(name: 'whatsapp' | 'email'): NotificationChannel {
  return {
    name,
    send: (message) => {
      received.push(message);
      return Promise.resolve({ providerMessageId: `${name}-${String(received.length)}` });
    },
  };
}

const DEPS: CustomerAccountDependencies = {
  database: client,
  channels: [buildKeepingChannel('whatsapp'), buildKeepingChannel('email')],
  codeKey: ORDER_DEPS.codeKey,
};

let shop: OrderShop;
let other: OrderShop;

/**
 * Reads the code last sent.
 *
 * @returns The code.
 */
function readSentCode(): string {
  return /\d{6}/u.exec(received.at(-1)?.text ?? '')?.[0] ?? '';
}

/**
 * Signs a contact in to a shop with the code sent to it.
 *
 * @param target - The shop.
 * @param contact - The email or phone.
 * @returns The session token.
 */
async function signShopperIn(target: OrderShop, contact: string): Promise<string> {
  await sendCustomerSignInCode(DEPS, target.storeId, { contact, locale: 'en' });
  const session = await confirmCustomerSignIn(DEPS, target.storeId, {
    contact,
    code: readSentCode(),
    remember: true,
  });
  return session.token;
}

/**
 * Places a confirmed order of two gift cards with a phone, and ships it all.
 *
 * @param phone - The shopper's phone.
 * @returns The shipped order.
 */
async function placeShippedOrder(phone: string): Promise<StoreOrder> {
  const order = await placeShopConfirmedOrder(shop, [[shop.card, 2]], { phone });
  return createOrderFulfillment(client, readShopOwner(shop), shop.storeId, order.id, {
    locationId: shop.warehouseId,
    lines: order.lines.map((line) => ({ orderLineId: line.id, quantity: line.quantity })),
  });
}

/**
 * Makes a phone of its own for a test.
 *
 * @returns An E.164 Jordanian mobile.
 */
function buildTestPhone(): string {
  return `+96278${String(Math.floor(Math.random() * 10_000_000)).padStart(7, '0')}`;
}

beforeAll(async () => {
  shop = await createOrderShop();
  other = await createOrderShop();
});

describe('signing in with a code', () => {
  it('signs in by WhatsApp into the customer of the phone, with their orders', async () => {
    const phone = buildTestPhone();
    const order = await placeShippedOrder(phone);
    const sent = await sendCustomerSignInCode(DEPS, shop.storeId, {
      contact: phone,
      locale: 'ar',
    });
    expect(sent.channel).toBe('whatsapp');
    expect(sent.recipientMask).not.toContain(phone.slice(-6, -2));
    expect(received.at(-1)?.text).toContain('رمز الدخول');
    const session = await confirmCustomerSignIn(DEPS, shop.storeId, {
      contact: phone,
      code: readSentCode(),
      remember: false,
    });
    expect(session.persistent).toBe(false);
    const customerId = await readCustomerSession(client, shop.storeId, session.token);
    expect(customerId).toBe(order.customerId);
    const me = await readOwnCustomer(client, shop.storeId, session.token);
    expect(me).toMatchObject({ phone, firstName: 'Ahmad', ordersCount: 1 });
    expect(me).not.toHaveProperty('notes');
    const page = await listCustomerOrders(client, shop.storeId, customerId ?? '', 1);
    expect(page.items).toEqual([
      expect.objectContaining({ number: order.number, itemCount: 2, status: 'confirmed' }),
    ]);
  });

  it('signs in by email into a new customer when none has it', async () => {
    const email = `new-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const sent = await sendCustomerSignInCode(DEPS, shop.storeId, { contact: email, locale: 'en' });
    expect(sent.channel).toBe('email');
    expect(sent.recipientMask).toContain('@');
    const token = (
      await confirmCustomerSignIn(DEPS, shop.storeId, {
        contact: email.toUpperCase(),
        code: readSentCode(),
        remember: true,
      })
    ).token;
    const me = await readOwnCustomer(client, shop.storeId, token);
    expect(me).toMatchObject({ email, phone: null, ordersCount: 0, addresses: [] });
    // They name themselves; their email stays the one they signed in with.
    const named = await saveOwnCustomerDetails(client, shop.storeId, token, {
      firstName: 'Lina',
      lastName: 'Haddad',
      marketingConsent: true,
    });
    expect(named).toMatchObject({ firstName: 'Lina', email, phone: null, marketingConsent: true });
    expect(
      await catchCustomerError(
        saveOwnCustomerDetails(client, shop.storeId, token, { firstName: ' ' }),
      ),
    ).toEqual(['VALIDATION', 'firstName']);
  });

  it('refuses a second code within a minute, a wrong code, an expired try count, and reuse', async () => {
    const phone = buildTestPhone();
    await sendCustomerSignInCode(DEPS, shop.storeId, { contact: phone, locale: 'en' });
    expect(
      await catchCustomerError(
        sendCustomerSignInCode(DEPS, shop.storeId, { contact: phone, locale: 'en' }),
      ),
    ).toEqual(['TOO_SOON', undefined]);
    const code = readSentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < SIGN_IN_CODE_ATTEMPTS; attempt += 1) {
      expect(
        await catchCustomerError(
          confirmCustomerSignIn(DEPS, shop.storeId, {
            contact: phone,
            code: wrong,
            remember: false,
          }),
        ),
      ).toEqual(['CODE_INVALID', undefined]);
    }
    expect(
      await catchCustomerError(
        confirmCustomerSignIn(DEPS, shop.storeId, { contact: phone, code, remember: false }),
      ),
    ).toEqual(['CODE_LOCKED', undefined]);
    // A code is good once only.
    const fresh = buildTestPhone();
    await signShopperIn(shop, fresh);
    expect(
      await catchCustomerError(
        confirmCustomerSignIn(DEPS, shop.storeId, {
          contact: fresh,
          code: readSentCode(),
          remember: false,
        }),
      ),
    ).toEqual(['CODE_INVALID', undefined]);
    expect(
      await catchCustomerError(
        sendCustomerSignInCode(DEPS, shop.storeId, { contact: 'not a contact', locale: 'en' }),
      ),
    ).toEqual(['VALIDATION', 'contact']);
  });

  it("keeps a store's code and session to that store, and signing out ends it", async () => {
    const phone = buildTestPhone();
    await sendCustomerSignInCode(DEPS, shop.storeId, { contact: phone, locale: 'en' });
    expect(
      await catchCustomerError(
        confirmCustomerSignIn(DEPS, other.storeId, {
          contact: phone,
          code: readSentCode(),
          remember: false,
        }),
      ),
    ).toEqual(['CODE_INVALID', undefined]);
    const token = await confirmCustomerSignIn(DEPS, shop.storeId, {
      contact: phone,
      code: readSentCode(),
      remember: false,
    }).then((session) => session.token);
    expect(await readCustomerSession(client, other.storeId, token)).toBeNull();
    expect(await catchCustomerError(readOwnCustomer(client, other.storeId, token))).toEqual([
      'FORBIDDEN',
      undefined,
    ]);
    await revokeCustomerSession(client, shop.storeId, token);
    expect(await readCustomerSession(client, shop.storeId, token)).toBeNull();
    expect(await readCustomerSession(client, shop.storeId, 'x'.repeat(43))).toBeNull();
  });
});

describe('the signed-in shopper', () => {
  it("joins their order to their account, saving the order's phone when they had none", async () => {
    const email = `buyer-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const token = await signShopperIn(shop, email);
    const me = await readOwnCustomer(client, shop.storeId, token);
    const phone = buildTestPhone();
    const cart = await fillShopCart(shop, [[shop.card, 1]]);
    const placed = await createOrder(
      ORDER_DEPS,
      shop.storeId,
      cart,
      buildShopOrderInput(shop, { phone, email: null, customerToken: token }),
    );
    const page = await listCustomerOrders(client, shop.storeId, me.id, 1);
    expect(page.items.map((item) => item.number)).toEqual([placed.number]);
    expect(await readOwnCustomer(client, shop.storeId, token)).toMatchObject({
      email,
      phone,
      ordersCount: 1,
      addresses: [expect.objectContaining({ isDefault: true })],
    });
    // A forged token is no session: the order goes to its phone's customer.
    const other = await createOrder(
      ORDER_DEPS,
      shop.storeId,
      await fillShopCart(shop, [[shop.card, 1]]),
      buildShopOrderInput(shop, { customerToken: 'f'.repeat(43) }),
    );
    expect((await listCustomerOrders(client, shop.storeId, me.id, 1)).items).toHaveLength(1);
    expect(other.number).toBeGreaterThan(placed.number);
  });

  it('adds, changes and deletes only their own addresses', async () => {
    const token = await signShopperIn(shop, buildTestPhone());
    const place = {
      firstName: 'Rana',
      lastName: 'Saleh',
      address1: 'University St 4',
      city: 'Irbid',
      region: 'JO-IR',
      country: 'JO',
    };
    const address = { label: 'Home', address: place, isDefault: true };
    const saved = await saveOwnCustomerAddress(client, shop.storeId, token, null, address);
    const addressId = saved.addresses[0]?.id ?? '';
    expect(saved.addresses).toEqual([expect.objectContaining({ label: 'Home', isDefault: true })]);
    const changed = await saveOwnCustomerAddress(client, shop.storeId, token, addressId, {
      ...address,
      address: { ...place, city: 'Zarqa' },
    });
    expect(changed.addresses[0]?.address).toMatchObject({ city: 'Zarqa' });
    // Another shopper cannot touch it.
    const stranger = await signShopperIn(shop, buildTestPhone());
    expect(
      await catchCustomerError(deleteOwnCustomerAddress(client, shop.storeId, stranger, addressId)),
    ).toEqual(['NOT_FOUND', undefined]);
    const left = await deleteOwnCustomerAddress(client, shop.storeId, token, addressId);
    expect(left.addresses).toEqual([]);
  });

  it('reads their order and asks for a return of shipped units, never another’s order', async () => {
    const phone = buildTestPhone();
    const order = await placeShippedOrder(phone);
    const customerId = order.customerId ?? '';
    const shown = await readCustomerOrder(client, shop.storeId, customerId, order.number);
    expect(shown).toMatchObject({ canRequestReturn: true, returns: [] });
    expect(shown.lines[0]).toMatchObject({ quantity: 2, returnableQuantity: 2 });
    expect(shown).not.toHaveProperty('events');
    const lineId = shown.lines[0]?.id ?? '';
    const asked = await requestCustomerOrderReturn(client, shop.storeId, customerId, order.number, {
      lines: [{ orderLineId: lineId, quantity: 1 }],
      reason: 'Too small',
      note: 'Please collect on Sunday',
    });
    expect(asked.returns).toEqual([
      expect.objectContaining({ status: 'requested', reason: 'Too small' }),
    ]);
    expect(asked.lines[0]?.returnableQuantity).toBe(1);
    await expect(
      requestCustomerOrderReturn(client, shop.storeId, customerId, order.number, {
        lines: [{ orderLineId: lineId, quantity: 2 }],
        reason: 'Again',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'lines' });
    // Another customer's order reads as not found.
    const stranger = await placeShippedOrder(buildTestPhone());
    await expect(
      readCustomerOrder(client, shop.storeId, customerId, stranger.number),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      requestCustomerOrderReturn(client, shop.storeId, customerId, stranger.number, {
        lines: [{ orderLineId: stranger.lines[0]?.id ?? '', quantity: 1 }],
        reason: 'Not mine',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
