// The store's messages against the real test database (docs/tasks/P4-09-order-notifications.md,
// P4-09a): a merchant's texts are checked; each order event sends its message to the shopper
// by email (from the store, with the order's link) and WhatsApp, on the channels the store
// left on, once; a shipment carries its tracking; the store's people get new orders and low
// stock by email unless they stopped it; settings need their right; stores stay apart.
import { randomUUID } from 'node:crypto';
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { productVariants } from '../src/modules/catalog/index.ts';
import { accountMembers } from '../src/modules/accounts/index.ts';
import { recordOutboxEvent, registerOutboxConsumer } from '../src/modules/events/index.ts';
import {
  handleOrderMessageEvent,
  handleStaffAlertEvent,
  renderOrderMessageEmail,
  renderStoreMessagePreview,
} from '../src/modules/messages/index.ts';
import {
  MESSAGE_CATALOGS,
  NotificationSettingsError,
  listMemberAlertPreferences,
  listStoreMessageSettings,
  parseMessageTexts,
  saveMemberAlertPreference,
  saveStoreMessageSetting,
} from '../src/modules/notifications/index.ts';
import {
  cancelOrder,
  confirmOrderManually,
  createOrderFulfillment,
} from '../src/modules/orders/index.ts';
import { assignStoreRole, findTemplateRoleId } from '../src/modules/permissions/index.ts';
import { createPerson } from './identity-harness.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  createOrderShop,
  fillShopCart,
  readShopOwner,
  type OrderShop,
} from './order-harness.ts';
import { createOrder } from '../src/modules/orders/index.ts';
import { addMemberWithRole, client } from './store-harness.ts';
import { MESSAGE_DEPS, mailed, takeStoreDeliveries, whatsapped } from './message-harness.ts';

/** This file's consumers, registered before any event. */
const ORDER_CONSUMER = `test-orders-${randomUUID().slice(0, 8)}`;
const STAFF_CONSUMER = `test-staff-${randomUUID().slice(0, 8)}`;

let shop: OrderShop;

/**
 * Runs the order messages over a store's waiting events.
 *
 * @param target - The shop.
 * @returns Resolves once handled.
 */
async function runOrderMessages(target: OrderShop): Promise<void> {
  for (const delivery of await takeStoreDeliveries(ORDER_CONSUMER, target.storeId)) {
    await handleOrderMessageEvent(MESSAGE_DEPS, delivery);
  }
}

/**
 * Places an order in a shop.
 *
 * @param target - The shop.
 * @param change - What the order changes.
 * @returns The order's id.
 */
async function placeShopOrder(
  target: OrderShop,
  change: Parameters<typeof buildShopOrderInput>[1] = {},
): Promise<string> {
  const token = await fillShopCart(target, [[target.card, 1]]);
  return (await createOrder(ORDER_DEPS, target.storeId, token, buildShopOrderInput(target, change)))
    .orderId;
}

beforeAll(async () => {
  await registerOutboxConsumer(client, ORDER_CONSUMER, [
    'order.placed',
    'order.confirmed',
    'order.fulfilled',
    'order.cancelled',
    'order.refunded',
  ]);
  await registerOutboxConsumer(client, STAFF_CONSUMER, [
    'order.placed',
    'inventory.lowStock',
    'store.orderLimitNear',
    'payment.disputeOpened',
  ]);
  shop = await createOrderShop();
});

beforeEach(() => {
  mailed.length = 0;
  whatsapped.length = 0;
});

describe('the merchant’s texts', () => {
  it('keeps the catalogs in step, and refuses unknown variables and broken subjects', () => {
    expect(Object.keys(MESSAGE_CATALOGS.ar).sort()).toEqual(
      Object.keys(MESSAGE_CATALOGS.en).sort(),
    );
    expect(
      parseMessageTexts('shippingUpdate', 'ar', { subject: ' شُحن {order_number} ', body: '' }),
    ).toEqual({ subject: 'شُحن {order_number}' });
    for (const texts of [
      { subject: 'Hi {iban}' },
      { subject: 'Two\nlines' },
      { body: 'x'.repeat(2001) },
    ]) {
      expect(() => parseMessageTexts('orderConfirmation', 'en', texts)).toThrow(
        NotificationSettingsError,
      );
    }
  });

  it('escapes a shopper’s name in the email and fills the merchant’s text', () => {
    const email = renderOrderMessageEmail(
      'orderConfirmation',
      {
        storeName: 'Urban Threads',
        orderUrl: 'https://shop.example/orders/t',
        locale: 'en',
        order: {
          number: 1001,
          currency: 'JOD',
          paymentMethod: 'cod',
          shippingAddress: {
            firstName: '<b>Rana</b>',
            lastName: 'Saleh',
            address1: 'Rainbow St 12',
            address2: null,
            city: 'Amman',
            region: 'JO-AM',
            country: 'JO',
          },
          shippingRate: { name: 'Standard' },
          lines: [{ productTitle: 'Shirt', variantTitle: 'M', quantity: 1, lineTotal: 25_000 }],
          totals: {
            subtotal: 25_000,
            shipping: 3_000,
            codFee: 0,
            tax: 0,
            taxIncluded: true,
            total: 28_000,
          },
        },
      },
      { heading: 'Hello {customer_name} from {store_name}' },
    );
    expect(email.html).toContain('Hello &lt;b&gt;Rana&lt;/b&gt; from Urban Threads');
    expect(email.html).not.toContain('<b>Rana</b>');
    expect(email.html).toContain('href="https://shop.example/orders/t"');
    expect(email.subject).toBe('Order #1001 confirmed — thank you, <b>Rana</b>!');
  });
});

describe('the settings (screen 47)', () => {
  it('shows the defaults, saves channels and texts, and needs its right', async () => {
    const { owner, storeId, accountId } = shop;
    const defaults = await listStoreMessageSettings(client, owner, storeId);
    expect(
      defaults.map((setting) => [setting.message, setting.emailEnabled, setting.whatsappEnabled]),
    ).toEqual([
      ['orderConfirmation', true, true],
      ['shippingUpdate', true, true],
      ['orderCancelled', true, false],
      ['orderRefunded', true, false],
      ['abandonedCheckout', true, true],
    ]);
    const viewer = await addMemberWithRole(owner, accountId, storeId, 'support');
    await expect(
      saveStoreMessageSetting(client, viewer, storeId, 'orderCancelled', {
        emailEnabled: false,
        whatsappEnabled: false,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      saveStoreMessageSetting(client, owner, storeId, 'orderCancelled', {
        emailEnabled: true,
        whatsappEnabled: false,
        texts: { ar: { subject: 'سطر {wrong}' } },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION', field: 'ar.subject' });
    const preview = await renderStoreMessagePreview(
      client,
      owner,
      storeId,
      'shippingUpdate',
      'ar',
      {
        heading: 'في الطريق يا {customer_name}',
      },
    );
    expect(preview.html).toContain('في الطريق يا أحمد');
    expect(preview.html).toContain('AX 4482 1190 23');
  });

  it('lets each member stop an alert for themselves, and says which reach them', async () => {
    const { owner, storeId, accountId } = shop;
    const accountant = await addMemberWithRole(owner, accountId, storeId, 'accountant');
    expect(await listMemberAlertPreferences(client, accountant, storeId)).toEqual([
      { alert: 'newOrder', enabled: true, available: true },
      { alert: 'lowStock', enabled: true, available: false },
      { alert: 'orderLimit', enabled: true, available: false },
      // The accountant sees the payouts, so disputes reach them (P5-07).
      { alert: 'disputeOpened', enabled: true, available: true },
    ]);
    const after = await saveMemberAlertPreference(client, accountant, storeId, 'newOrder', false);
    expect(after[0]).toMatchObject({ alert: 'newOrder', enabled: false });
    const stranger = await createOrderShop();
    await expect(
      listMemberAlertPreferences(client, accountant, stranger.storeId),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('the shopper’s messages', () => {
  it('confirms a transfer order by email from the store and by WhatsApp, once', async () => {
    const orderId = await placeShopOrder(shop, {
      paymentMethod: 'bank_transfer',
      email: 'rana@example.com',
    });
    const deliveries = await takeStoreDeliveries(ORDER_CONSUMER, shop.storeId);
    const placed = deliveries.find((delivery) => delivery.payload['orderId'] === orderId);
    if (!placed) throw new Error('no order.placed delivery');
    expect(placed.kind).toBe('order.placed');
    await handleOrderMessageEvent(MESSAGE_DEPS, placed);
    expect(mailed).toHaveLength(1);
    expect(mailed[0]).toMatchObject({
      to: 'rana@example.com',
      from: { name: 'Urban Threads', address: 'no-reply@zkzok.local' },
      subject: expect.stringContaining('#') as unknown,
    });
    expect(mailed[0]?.html).toMatch(
      /href="http:\/\/cat-[\w-]+\.localhost:4330\/orders\/[\w-]{43}"/u,
    );
    expect(whatsapped).toEqual([
      expect.objectContaining({
        whatsappTemplate: expect.objectContaining({ name: 'order_confirmed' }) as unknown,
      }),
    ]);
    // The same event again sends nothing.
    await handleOrderMessageEvent(MESSAGE_DEPS, placed);
    expect(mailed).toHaveLength(1);
    expect(whatsapped).toHaveLength(1);
  });

  it('waits for a cash-on-delivery order’s code, and follows the store’s channels and texts', async () => {
    await saveStoreMessageSetting(client, shop.owner, shop.storeId, 'orderConfirmation', {
      emailEnabled: true,
      whatsappEnabled: false,
      texts: { ar: { subject: 'طلبك {order_number} مؤكَّد' } },
    });
    const orderId = await placeShopOrder(shop, { email: 'lina@example.com' });
    await runOrderMessages(shop);
    expect(mailed).toEqual([]);
    await confirmOrderManually(client, readShopOwner(shop), shop.storeId, orderId);
    await runOrderMessages(shop);
    expect(mailed.map((email) => email.subject)).toEqual([
      expect.stringMatching(/^طلبك \d+ مؤكَّد$/u),
    ]);
    expect(whatsapped).toEqual([]);
  });

  it('tells of a cancellation', async () => {
    const orderId = await placeShopOrder(shop, { email: 'sami@example.com' });
    await cancelOrder(client, readShopOwner(shop), shop.storeId, orderId, 'Out of stock');
    await runOrderMessages(shop);
    expect(mailed.map((email) => email.subject)).toEqual([expect.stringContaining('أُلغي')]);
  });
});

/**
 * Adds a person with an email to a shop's team, with a template role: an alert's recipient.
 *
 * @param shop - The shop.
 * @param template - The role.
 * @returns The person.
 */
async function addAlertPerson(shop: OrderShop, template: 'fulfillment' | 'manager' | 'accountant') {
  const person = await createPerson({ name: 'Omar Haddad' });
  await runInTenantContext(client, { accountId: shop.accountId }, (tx) =>
    tx.insert(accountMembers).values({
      accountId: shop.accountId,
      userId: person.userId,
      role: 'member',
    }),
  );
  const roleId = await findTemplateRoleId(client, shop.owner, shop.accountId, template);
  await assignStoreRole(client, shop.owner, {
    storeId: shop.storeId,
    memberUserId: person.userId,
    roleId,
  });
  return person;
}

describe('the store’s people', () => {
  it('get a new order and low stock by email, unless they stopped it', async () => {
    const staffShop = await createOrderShop();
    const person = await addAlertPerson(staffShop, 'fulfillment');
    // The shirt's alert at 2: an order of two of its three takes it there.
    await runInTenantContext(client, { storeId: staffShop.storeId }, (tx) =>
      tx
        .update(productVariants)
        .set({ lowStockThreshold: 2 })
        .where(eq(productVariants.id, staffShop.shirt)),
    );
    const token = await fillShopCart(staffShop, [[staffShop.shirt, 2]]);
    await createOrder(ORDER_DEPS, staffShop.storeId, token, buildShopOrderInput(staffShop));
    for (const delivery of await takeStoreDeliveries(STAFF_CONSUMER, staffShop.storeId)) {
      await handleStaffAlertEvent(MESSAGE_DEPS, delivery);
    }
    expect(mailed.map((email) => email.to)).toEqual([person.email, person.email]);
    const newOrder = mailed.find((email) => email.subject.startsWith('طلب جديد'));
    const lowStock = mailed.find((email) => email.subject.startsWith('مخزون منخفض'));
    expect(newOrder?.html).toContain(`/s/${staffShop.storeId}/orders/`);
    expect(lowStock?.html).toContain(`/s/${staffShop.storeId}/inventory`);
    // Stopped: the next order reaches nobody; the stock is already low, so no second alert.
    mailed.length = 0;
    await saveMemberAlertPreference(client, person.userId, staffShop.storeId, 'newOrder', false);
    const again = await fillShopCart(staffShop, [[staffShop.shirt, 1]]);
    await createOrder(ORDER_DEPS, staffShop.storeId, again, buildShopOrderInput(staffShop));
    for (const delivery of await takeStoreDeliveries(STAFF_CONSUMER, staffShop.storeId)) {
      await handleStaffAlertEvent(MESSAGE_DEPS, delivery);
    }
    expect(mailed).toEqual([]);
  });
});

describe('the order limit alert', () => {
  it('tells the store’s people how many of the month’s orders are taken (P5-03)', async () => {
    const limitShop = await createOrderShop();
    // Who handles the settings hears of it; fulfilment staff do not.
    const manager = await addAlertPerson(limitShop, 'manager');
    await addAlertPerson(limitShop, 'fulfillment');
    mailed.length = 0;
    await runInTenantContext(client, { storeId: limitShop.storeId }, (tx) =>
      recordOutboxEvent(tx, limitShop.storeId, {
        kind: 'store.orderLimitNear',
        payload: { count: 40, limit: 50 },
      }),
    );
    for (const delivery of await takeStoreDeliveries(STAFF_CONSUMER, limitShop.storeId)) {
      await handleStaffAlertEvent(MESSAGE_DEPS, delivery);
    }
    expect(mailed.map((email) => email.to)).toEqual([manager.email]);
    expect(mailed[0]?.subject).toBe('40 من 50 طلبًا هذا الشهر');
    expect(mailed[0]?.html).toContain(`/s/${limitShop.storeId}/settings/verification`);
  });
});

describe('the dispute alert', () => {
  it('tells who sees the payouts that a payment is disputed (P5-07)', async () => {
    const disputeShop = await createOrderShop();
    // The accountant sees the payouts; fulfilment staff do not.
    const accountant = await addAlertPerson(disputeShop, 'accountant');
    await addAlertPerson(disputeShop, 'fulfillment');
    mailed.length = 0;
    await runInTenantContext(client, { storeId: disputeShop.storeId }, (tx) =>
      recordOutboxEvent(tx, disputeShop.storeId, {
        kind: 'payment.disputeOpened',
        payload: {
          appId: 'stripe',
          id: 'dp_1',
          amount: 89_000,
          currency: 'JOD',
          reason: 'product_not_received',
        },
      }),
    );
    for (const delivery of await takeStoreDeliveries(STAFF_CONSUMER, disputeShop.storeId)) {
      await handleStaffAlertEvent(MESSAGE_DEPS, delivery);
    }
    expect(mailed.map((email) => email.to)).toEqual([accountant.email]);
    expect(mailed[0]?.subject).toContain('Stripe');
    expect(mailed[0]?.html).toContain('product not received');
    expect(mailed[0]?.html).toContain(`/s/${disputeShop.storeId}/payouts`);
  });
});

describe('fulfilment messages', () => {
  it('sends the shipping update with the carrier and tracking number', async () => {
    const codId = await placeShopOrder(shop, { email: 'nour@example.com' });
    const confirmedCod = await confirmOrderManually(
      client,
      readShopOwner(shop),
      shop.storeId,
      codId,
    );
    await createOrderFulfillment(client, readShopOwner(shop), shop.storeId, codId, {
      locationId: shop.warehouseId,
      carrier: 'Aramex',
      trackingNumber: 'AX 4482',
      lines: confirmedCod.lines.map((line) => ({ orderLineId: line.id, quantity: line.quantity })),
    });
    await runOrderMessages(shop);
    const shipped = mailed.find((email) => email.subject.includes('في الطريق'));
    expect(shipped?.html).toContain('AX 4482');
    expect(shipped?.html).toContain('Aramex');
  });
});
