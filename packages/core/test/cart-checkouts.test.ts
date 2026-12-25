// Started checkouts and their reminder (P4-10): the contact kept with the cart, the one
// reminder after the store's delay (email 170 and WhatsApp), the link that brings the cart
// back, the order that closes it as recovered, the opt-out, and the store turning it off.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CartError,
  applyCartReminderOptOut,
  cartCheckouts,
  createCartRecoveryToken,
  listDueCartReminders,
  listStoreCartCheckouts,
  readStoreCartRecovery,
  saveStoreCartRecovery,
  sendCartReminderByHand,
  sumStoreCartRecovery,
  readCart,
  readCartReminder,
  requestCartReminder,
  restoreCartFromReminder,
  saveCartCheckoutContact,
  storeCartRecovery,
} from '../src/modules/cart/index.ts';
import { registerOutboxConsumer } from '../src/modules/events/index.ts';
import { handleCartReminderEvent } from '../src/modules/messages/index.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import { MESSAGE_DEPS, mailed, takeStoreDeliveries, whatsapped } from './message-harness.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

const DEPS = { ...ORDER_DEPS, recoveryKey: MESSAGE_DEPS.recoveryKey };

/** This file's consumer, registered before any event. */
const CONSUMER = `test-cart-${randomUUID().slice(0, 8)}`;

let shop: OrderShop;

/**
 * Reads a store's checkouts, oldest first.
 *
 * @param storeId - The store.
 * @returns The rows.
 */
async function listShopCheckouts(storeId: string): Promise<(typeof cartCheckouts.$inferSelect)[]> {
  return runInTenantContext(client, { storeId }, (tx) =>
    tx
      .select()
      .from(cartCheckouts)
      .where(eq(cartCheckouts.storeId, storeId))
      .orderBy(cartCheckouts.number),
  );
}

/**
 * Moves a checkout's contact back in time, as if typed hours ago.
 *
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @param hours - How long ago.
 * @returns Resolves once moved.
 */
async function ageCheckout(storeId: string, checkoutId: string, hours: number): Promise<void> {
  await runInTenantContext(client, { storeId }, (tx) =>
    tx
      .update(cartCheckouts)
      .set({ contactUpdatedAt: new Date(Date.now() - hours * 3_600_000) })
      .where(eq(cartCheckouts.id, checkoutId)),
  );
}

/**
 * Whether a checkout is due its reminder now.
 *
 * @param checkoutId - The checkout.
 * @returns Whether listed.
 */
async function isCheckoutDue(checkoutId: string): Promise<boolean> {
  return (await listDueCartReminders(client)).some((due) => due.checkoutId === checkoutId);
}

/**
 * Starts a checkout in the shop: a cart with a shirt, and a contact typed.
 *
 * @param contact - The contact.
 * @returns The cart's token and the checkout.
 */
async function startShopCheckout(
  contact: Parameters<typeof saveCartCheckoutContact>[3],
): Promise<{ cartToken: string; checkout: typeof cartCheckouts.$inferSelect }> {
  const cartToken = await fillShopCart(shop, [[shop.card, 2]]);
  expect(
    await saveCartCheckoutContact(DEPS, shop.storeId, cartToken, contact, { locale: 'en' }),
  ).toBe(true);
  const checkout = (await listShopCheckouts(shop.storeId)).at(-1);
  if (!checkout) throw new Error('no checkout');
  return { cartToken, checkout };
}

beforeAll(async () => {
  await registerOutboxConsumer(client, CONSUMER, ['checkout.abandoned']);
  shop = await createOrderShop();
});

describe('the checkout’s contact', () => {
  it('opens a numbered checkout once per cart, and keeps only a contact that reads', async () => {
    const cartToken = await fillShopCart(shop, [[shop.card, 1]]);
    const save = (contact: Parameters<typeof saveCartCheckoutContact>[3]) =>
      saveCartCheckoutContact(DEPS, shop.storeId, cartToken, contact, { locale: 'en' });
    expect(await save({ email: 'not an email', phone: '12' })).toBe(false);
    expect(await save({ email: ' Rana@Example.com ', firstName: 'Rana' })).toBe(true);
    expect(await save({ email: 'rana@example.com', phone: '0791234567x' })).toBe(true);
    expect(await save({ email: 'rana@example.com', phone: '+962791234567' })).toBe(true);
    const rows = await listShopCheckouts(shop.storeId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      number: 1001,
      email: 'rana@example.com',
      phone: '+962791234567',
      locale: 'en',
      itemCount: 1,
      subtotal: 5_000,
      currency: 'JOD',
      orderId: null,
      reminderSentAt: null,
    });
    // Nothing is kept for an unknown cart or an empty one.
    expect(
      await saveCartCheckoutContact(DEPS, shop.storeId, 'x'.repeat(43), { email: 'a@b.co' }),
    ).toBe(false);
  });
});

describe('the reminder', () => {
  it('is due after the store’s delay once, sends email 170 and WhatsApp, and brings the cart back', async () => {
    const { cartToken, checkout } = await startShopCheckout({
      email: 'lina@example.com',
      phone: '+962790000111',
      firstName: 'Lina',
    });
    expect(await isCheckoutDue(checkout.id)).toBe(false);
    await ageCheckout(shop.storeId, checkout.id, 2);
    expect(await isCheckoutDue(checkout.id)).toBe(true);
    expect(await requestCartReminder(client, shop.storeId, checkout.id)).toBe(true);
    expect(await requestCartReminder(client, shop.storeId, checkout.id)).toBe(false);
    expect(await isCheckoutDue(checkout.id)).toBe(false);

    const before = mailed.length;
    for (const delivery of await takeStoreDeliveries(CONSUMER, shop.storeId)) {
      await handleCartReminderEvent(MESSAGE_DEPS, delivery);
    }
    const email = mailed.slice(before).find((sent) => sent.to === 'lina@example.com');
    expect(email?.subject).toMatch(/^Your cart at .+ is waiting$/u);
    const token = createCartRecoveryToken(MESSAGE_DEPS.recoveryKey, checkout.id);
    expect(email?.html).toContain(`/en/cart/recover/${token}`);
    expect(email?.html).toContain(`/en/cart/unsubscribe/${token}`);
    expect(email?.text).toContain('Return to your cart');
    expect(whatsapped.at(-1)?.whatsappTemplate).toMatchObject({ name: 'cart_reminder' });
    const [row] = (await listShopCheckouts(shop.storeId)).filter(
      (entry) => entry.id === checkout.id,
    );
    expect(row?.reminderChannel).toBe('email');

    // The link brings the same cart back under a new token; the old one stops working.
    const restored = await restoreCartFromReminder(client, shop.storeId, token);
    expect(restored?.itemCount).toBe(2);
    expect((await readCart(ORDER_DEPS, shop.storeId, restored?.cartToken ?? null)).itemCount).toBe(
      2,
    );
    expect((await readCart(ORDER_DEPS, shop.storeId, cartToken)).itemCount).toBe(0);
    expect(await restoreCartFromReminder(client, shop.storeId, 'y'.repeat(43))).toBeNull();

    // Its order closes the checkout as recovered; the link then brings nothing back.
    const placed = await createOrder(
      ORDER_DEPS,
      shop.storeId,
      restored?.cartToken ?? null,
      buildShopOrderInput(shop),
    );
    const [closed] = (await listShopCheckouts(shop.storeId)).filter(
      (entry) => entry.id === checkout.id,
    );
    expect(closed).toMatchObject({ orderId: placed.orderId, recovered: true, cartId: null });
    expect(closed?.orderTotal).toBeGreaterThan(0);
    expect(await restoreCartFromReminder(client, shop.storeId, token)).toBeNull();
  });

  it('is not sent to a shopper who opted out, nor by a store that turned it off', async () => {
    const stopped = await startShopCheckout({ email: 'omar@example.com' });
    await ageCheckout(shop.storeId, stopped.checkout.id, 2);
    const token = createCartRecoveryToken(MESSAGE_DEPS.recoveryKey, stopped.checkout.id);
    expect(await applyCartReminderOptOut(client, shop.storeId, token)).toBe(true);
    expect(await isCheckoutDue(stopped.checkout.id)).toBe(false);
    // A later checkout with the same email is not reminded either.
    const again = await startShopCheckout({ email: 'OMAR@example.com' });
    await ageCheckout(shop.storeId, again.checkout.id, 2);
    expect(await isCheckoutDue(again.checkout.id)).toBe(false);
    expect(await applyCartReminderOptOut(client, shop.storeId, 'z'.repeat(43))).toBe(false);
    // A reminder already on its way when the shopper opts out is not sent either (P4-13).
    const queued = await startShopCheckout({ email: 'huda@example.com' });
    expect(await readCartReminder(DEPS, shop.storeId, queued.checkout.id)).not.toBeNull();
    const queuedToken = createCartRecoveryToken(MESSAGE_DEPS.recoveryKey, queued.checkout.id);
    expect(await applyCartReminderOptOut(client, shop.storeId, queuedToken)).toBe(true);
    expect(await readCartReminder(DEPS, shop.storeId, queued.checkout.id)).toBeNull();

    const other = await startShopCheckout({ phone: '+962790000222' });
    await ageCheckout(shop.storeId, other.checkout.id, 2);
    expect(await isCheckoutDue(other.checkout.id)).toBe(true);
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .update(storeCartRecovery)
        .set({ enabled: false })
        .where(eq(storeCartRecovery.storeId, shop.storeId)),
    );
    expect(await isCheckoutDue(other.checkout.id)).toBe(false);
    await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .update(storeCartRecovery)
        .set({ enabled: true, delayHours: 6 })
        .where(eq(storeCartRecovery.storeId, shop.storeId)),
    );
    expect(await isCheckoutDue(other.checkout.id)).toBe(false);
    await ageCheckout(shop.storeId, other.checkout.id, 7);
    expect(await isCheckoutDue(other.checkout.id)).toBe(true);
  });

  it('sends one reminder a day to a recipient however many carts name them (P4-12)', async () => {
    const own = await createOrderShop();
    const target = `target-${randomUUID().slice(0, 8)}@example.com`;
    const ids: string[] = [];
    for (let made = 0; made < 3; made += 1) {
      const cartToken = await fillShopCart(own, [[own.card, 1]]);
      await saveCartCheckoutContact(
        DEPS,
        own.storeId,
        cartToken,
        { email: target },
        { locale: 'en' },
      );
    }
    for (const row of await listShopCheckouts(own.storeId)) {
      ids.push(row.id);
      await ageCheckout(own.storeId, row.id, 2);
      expect(await requestCartReminder(client, own.storeId, row.id)).toBe(true);
    }
    const before = mailed.filter((sent) => sent.to === target).length;
    for (const delivery of await takeStoreDeliveries(CONSUMER, own.storeId)) {
      await handleCartReminderEvent(MESSAGE_DEPS, delivery);
    }
    expect(mailed.filter((sent) => sent.to === target).length - before).toBe(1);
    // Only the one sent shows its channel.
    const channels = (await listShopCheckouts(own.storeId)).map((row) => row.reminderChannel);
    expect(channels.filter((channel) => channel === 'email')).toHaveLength(1);
    expect(ids).toHaveLength(3);
  });

  it('keeps one store’s checkouts from another', async () => {
    const { checkout } = await startShopCheckout({ email: 'sara@example.com' });
    const elsewhere = await createOrderShop();
    expect(await requestCartReminder(client, elsewhere.storeId, checkout.id)).toBe(false);
    const token = createCartRecoveryToken(MESSAGE_DEPS.recoveryKey, checkout.id);
    expect(await restoreCartFromReminder(client, elsewhere.storeId, token)).toBeNull();
    expect(await applyCartReminderOptOut(client, elsewhere.storeId, token)).toBe(false);
    expect(await listShopCheckouts(elsewhere.storeId)).toEqual([]);
  });
});

/**
 * Runs a call and returns the refusal's code.
 *
 * @param work - The call.
 * @returns The code.
 */
async function catchCartError(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CartError) return error.code;
    throw error;
  }
  throw new Error('expected a CartError');
}

describe('the admin’s started checkouts (screen 63)', () => {
  it('lists them with their recovery, sums the 30 days, sends by hand once, and keeps contact from an accountant', async () => {
    const own = await createOrderShop();
    const saveIn = async (contact: Parameters<typeof saveCartCheckoutContact>[3]) => {
      const cartToken = await fillShopCart(own, [[own.card, 1]]);
      await saveCartCheckoutContact(DEPS, own.storeId, cartToken, contact, { locale: 'en' });
      return cartToken;
    };
    await saveIn({ email: 'first@example.com', firstName: 'Rana' });
    const recoveredToken = await saveIn({ phone: '+962790000333', firstName: 'Omar' });
    const ordered = await saveIn({ email: 'ordered@example.com' });
    await createOrder(ORDER_DEPS, own.storeId, ordered, buildShopOrderInput(own));
    const [first, second] = (await listShopCheckouts(own.storeId)).map((row) => row.id);
    // The second is reminded, its link opened, then ordered: recovered.
    expect(
      await sendCartReminderByHand(client, own.owner, own.storeId, second ?? ''),
    ).toMatchObject({ recovery: 'sent', canSend: false });
    expect(
      await catchCartError(sendCartReminderByHand(client, own.owner, own.storeId, second ?? '')),
    ).toBe('NOT_FOUND');
    await runInTenantContext(client, { storeId: own.storeId }, (tx) =>
      tx
        .update(cartCheckouts)
        .set({ reminderChannel: 'whatsapp' })
        .where(eq(cartCheckouts.id, second ?? '')),
    );
    const restored = await restoreCartFromReminder(
      client,
      own.storeId,
      createCartRecoveryToken(DEPS.recoveryKey, second ?? ''),
    );
    expect((await listStoreCartCheckouts(client, own.owner, own.storeId)).items[0]).toMatchObject({
      recovery: 'opened',
    });
    await createOrder(
      ORDER_DEPS,
      own.storeId,
      restored?.cartToken ?? null,
      buildShopOrderInput(own),
    );
    expect(recoveredToken).not.toBe(restored?.cartToken);

    const page = await listStoreCartCheckouts(client, own.owner, own.storeId);
    // The one ordered before any reminder is not abandoned.
    expect(page.items.map((item) => [item.id, item.recovery, item.canSend, item.channel])).toEqual([
      [second, 'recovered', false, 'whatsapp'],
      [first, 'notSent', true, 'email'],
    ]);
    expect(page.items[0]?.firstName).toBe('Omar');
    expect(page.items[0]?.orderNumber).toBeGreaterThan(0);
    expect(page).toMatchObject({ page: 1, pageCount: 1 });

    const summary = await sumStoreCartRecovery(client, own.owner, own.storeId);
    expect(summary.current).toMatchObject({ abandoned: 2, recovered: 1 });
    expect(summary.current.recoveredSales).toBeGreaterThan(0);
    expect(summary.previous).toEqual({ abandoned: 0, recovered: 0, recoveredSales: 0 });
    expect(summary).toMatchObject({
      currency: 'JOD',
      bestChannel: 'whatsapp',
      bestChannelRecovered: 1,
    });

    // An accountant reads names and masked contact; cannot send; nor change the settings.
    const accountant = await addMemberWithRole(own.owner, own.accountId, own.storeId, 'accountant');
    const seen = await listStoreCartCheckouts(client, accountant, own.storeId);
    expect(seen.items.map((item) => [item.email, item.phone])).toEqual([
      [null, '+962•••••0333'],
      ['f•••@example.com', null],
    ]);
    expect(
      await catchCartError(sendCartReminderByHand(client, accountant, own.storeId, first ?? '')),
    ).toBe('FORBIDDEN');
    expect(
      await catchCartError(
        saveStoreCartRecovery(client, accountant, own.storeId, { enabled: false, delayHours: 6 }),
      ),
    ).toBe('FORBIDDEN');
    // Another store's member sees none of it.
    const elsewhere = await createOrderShop();
    expect(await catchCartError(listStoreCartCheckouts(client, elsewhere.owner, own.storeId))).toBe(
      'NOT_FOUND',
    );
  });

  it('reads and saves the recovery settings, refusing a delay it does not offer', async () => {
    const own = await createOrderShop();
    expect(await readStoreCartRecovery(client, own.owner, own.storeId)).toEqual({
      enabled: true,
      delayHours: 1,
    });
    expect(
      await saveStoreCartRecovery(client, own.owner, own.storeId, {
        enabled: false,
        delayHours: 24,
      }),
    ).toEqual({ enabled: false, delayHours: 24 });
    expect(await readStoreCartRecovery(client, own.owner, own.storeId)).toEqual({
      enabled: false,
      delayHours: 24,
    });
    expect(
      await catchCartError(
        saveStoreCartRecovery(client, own.owner, own.storeId, { enabled: true, delayHours: 3 }),
      ),
    ).toBe('VALIDATION');
  });
});
