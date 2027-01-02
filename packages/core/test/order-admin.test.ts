// The store's orders in the admin against the real test database
// (docs/tasks/P4-06-admin-orders.md, P4-06a): the list's tabs, search and filters; an order
// with its timeline; marking a transfer paid, confirming by hand, cancelling with its stock
// given back, team notes; the permissions; and the worker's cancellation of orders whose time
// ran out. Two cancellations at once never both apply.
import { runInTenantContext } from '@zkzok/db';
import { eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { connectInventoryToCatalog } from '../src/modules/inventory/index.ts';
import {
  addOrderNote,
  cancelExpiredOrders,
  cancelOrder,
  confirmOrderManually,
  createOrder,
  findStoreOrder,
  listStoreOrders,
  markOrderPaid,
  orderConfirmationCodes,
  orders,
  type PlaceOrderInput,
} from '../src/modules/orders/index.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  readShopShirtReserved,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

let shop: OrderShop;
let owner: { userId: string; name: string };

/**
 * Places an order in the test's shop.
 *
 * @param lines - Variants and units.
 * @param change - What the order changes (way to pay, name, phone).
 * @returns The order's id and number.
 */
async function placeShopOrder(
  lines: readonly [string, number][],
  change: Partial<PlaceOrderInput> = {},
): Promise<{ id: string; number: number }> {
  const token = await fillShopCart(shop, lines);
  const placed = await createOrder(
    ORDER_DEPS,
    shop.storeId,
    token,
    buildShopOrderInput(shop, change),
  );
  return { id: placed.orderId, number: placed.number };
}

/**
 * Moves an order's creation back in time, so its deadline has passed.
 *
 * @param orderId - The order.
 * @param hours - How many hours back.
 * @returns Resolves once moved.
 */
async function ageOrder(orderId: string, hours: number): Promise<void> {
  await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
    tx
      .update(orders)
      .set({ createdAt: new Date(Date.now() - hours * 3_600_000) })
      .where(eq(orders.id, orderId)),
  );
}

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createOrderShop();
  owner = { userId: shop.owner, name: 'Ahmad Odeh' };
});

describe('listStoreOrders', () => {
  it('lists newest first with tab counts, searches, filters and pages', async () => {
    const cod = await placeShopOrder([[shop.card, 1]], { firstName: 'Rana', lastName: 'Odeh' });
    const transfer = await placeShopOrder([[shop.card, 2]], {
      paymentMethod: 'bank_transfer',
      firstName: 'Yazan',
      lastName: 'Ali',
      phone: '+962 79 555 1234',
    });
    const all = await listStoreOrders(client, owner.userId, shop.storeId);
    expect(all.items[0]).toMatchObject({
      id: transfer.id,
      number: transfer.number,
      customerName: 'Yazan Ali',
      paymentMethod: 'bank_transfer',
      paymentStatus: 'pending',
      status: 'awaiting_payment',
      currency: 'JOD',
      itemCount: 2,
    });
    expect(all.items.find((item) => item.id === cod.id)?.itemCount).toBe(1);
    expect(all.counts.toConfirm).toBeGreaterThanOrEqual(1);
    expect(all.counts.unpaid).toBeGreaterThanOrEqual(2);
    const toConfirm = await listStoreOrders(client, owner.userId, shop.storeId, {
      tab: 'toConfirm',
    });
    expect(toConfirm.items.every((item) => item.status === 'unconfirmed')).toBe(true);
    expect(toConfirm.items.map((item) => item.id)).toContain(cod.id);
    for (const search of [`#${String(transfer.number)}`, 'yazan', '5551234']) {
      const found = await listStoreOrders(client, owner.userId, shop.storeId, { search });
      expect(found.items.map((item) => item.id)).toEqual([transfer.id]);
    }
    const transfers = await listStoreOrders(client, owner.userId, shop.storeId, {
      paymentMethod: 'bank_transfer',
    });
    expect(transfers.items.every((item) => item.paymentMethod === 'bank_transfer')).toBe(true);
    const later = await listStoreOrders(client, owner.userId, shop.storeId, {
      createdFrom: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(later.total).toBe(0);
    const paged = await listStoreOrders(client, owner.userId, shop.storeId, {
      pageSize: 1,
      page: 2,
    });
    expect(paged).toMatchObject({ pageSize: 1, page: 2 });
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0]?.id).toBe(cod.id);
    expect(
      await catchOrderError(listStoreOrders(client, owner.userId, shop.storeId, { pageSize: 500 })),
    ).toEqual(['VALIDATION', 'pageSize']);
  });
});

describe('the order’s actions', () => {
  it('marks a transfer paid once, and refuses it for another order', async () => {
    const transfer = await placeShopOrder([[shop.card, 1]], { paymentMethod: 'bank_transfer' });
    const paid = await markOrderPaid(client, owner, shop.storeId, transfer.id);
    expect(paid).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(paid.confirmedAt).toEqual(expect.any(Date));
    expect(paid.events.map((event) => [event.kind, event.actorType, event.actorName])).toEqual([
      ['placed', 'shopper', null],
      ['markedPaid', 'member', 'Ahmad Odeh'],
    ]);
    expect(await catchOrderError(markOrderPaid(client, owner, shop.storeId, transfer.id))).toEqual([
      'INVALID_STATE',
      undefined,
    ]);
    const cod = await placeShopOrder([[shop.card, 1]]);
    expect((await catchOrderError(markOrderPaid(client, owner, shop.storeId, cod.id)))[0]).toBe(
      'INVALID_STATE',
    );
  });

  it('confirms a cash-on-delivery order by hand and drops its code', async () => {
    const cod = await placeShopOrder([[shop.card, 1]]);
    const confirmed = await confirmOrderManually(client, owner, shop.storeId, cod.id);
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.events.at(-1)).toMatchObject({
      kind: 'confirmedManually',
      actorName: 'Ahmad Odeh',
    });
    const codes = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx.select().from(orderConfirmationCodes).where(eq(orderConfirmationCodes.orderId, cod.id)),
    );
    expect(codes).toEqual([]);
  });

  it('cancels with a reason and gives the reserved units back, once', async () => {
    const before = await readShopShirtReserved(shop);
    const order = await placeShopOrder([[shop.shirt, 1]]);
    expect(await readShopShirtReserved(shop)).toBe(before + 1);
    const cancelled = await cancelOrder(client, owner, shop.storeId, order.id, ' Customer asked ');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(cancelled.events.at(-1)).toMatchObject({ kind: 'cancelled', note: 'Customer asked' });
    expect(await readShopShirtReserved(shop)).toBe(before);
    expect((await catchOrderError(cancelOrder(client, owner, shop.storeId, order.id, '')))[0]).toBe(
      'INVALID_STATE',
    );
    expect(await readShopShirtReserved(shop)).toBe(before);
    expect(
      await catchOrderError(cancelOrder(client, owner, shop.storeId, order.id, 'x'.repeat(501))),
    ).toEqual(['VALIDATION', 'reason']);
  });

  it('lets only one of two cancellations at once apply, giving the stock back once', async () => {
    const before = await readShopShirtReserved(shop);
    const order = await placeShopOrder([[shop.shirt, 1]]);
    const outcomes = await Promise.allSettled([
      cancelOrder(client, owner, shop.storeId, order.id, 'first'),
      cancelOrder(client, owner, shop.storeId, order.id, 'second'),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(await readShopShirtReserved(shop)).toBe(before);
    const found = await findStoreOrder(client, owner.userId, shop.storeId, order.id);
    expect(found.events.filter((event) => event.kind === 'cancelled')).toHaveLength(1);
  });

  it('writes team notes, and refuses an empty one', async () => {
    const order = await placeShopOrder([[shop.card, 1]]);
    const noted = await addOrderNote(client, owner, shop.storeId, order.id, ' Call before 5 ');
    expect(noted.events.at(-1)).toMatchObject({
      kind: 'note',
      note: 'Call before 5',
      actorType: 'member',
    });
    expect(
      await catchOrderError(addOrderNote(client, owner, shop.storeId, order.id, '  ')),
    ).toEqual(['VALIDATION', 'note']);
  });

  it('lets a viewer read but not change, and keeps other stores out', async () => {
    const order = await placeShopOrder([[shop.card, 1]]);
    const viewer = await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'support');
    expect((await findStoreOrder(client, viewer, shop.storeId, order.id)).lines).toHaveLength(1);
    const member = { userId: viewer, name: 'Support' };
    for (const work of [
      () => cancelOrder(client, member, shop.storeId, order.id, ''),
      () => confirmOrderManually(client, member, shop.storeId, order.id),
      () => addOrderNote(client, member, shop.storeId, order.id, 'hi'),
    ]) {
      expect((await catchOrderError(work()))[0]).toBe('FORBIDDEN');
    }
    const other = await createOrderShop();
    expect(
      (await catchOrderError(findStoreOrder(client, other.owner, other.storeId, order.id)))[0],
    ).toBe('NOT_FOUND');
    expect(
      (await catchOrderError(findStoreOrder(client, other.owner, shop.storeId, order.id)))[0],
    ).toBe('NOT_FOUND');
  });
});

describe('cancelExpiredOrders', () => {
  it('cancels unconfirmed orders after the store’s hours and unpaid transfers after its days', async () => {
    const before = await readShopShirtReserved(shop);
    const lateCod = await placeShopOrder([[shop.shirt, 1]]);
    const freshCod = await placeShopOrder([[shop.card, 1]]);
    const lateTransfer = await placeShopOrder([[shop.card, 1]], { paymentMethod: 'bank_transfer' });
    const recentTransfer = await placeShopOrder([[shop.card, 1]], {
      paymentMethod: 'bank_transfer',
    });
    // 24 hours for a code, 3 days for a transfer (the defaults).
    await ageOrder(lateCod.id, 25);
    await ageOrder(lateTransfer.id, 73);
    await ageOrder(recentTransfer.id, 25);
    expect(await cancelExpiredOrders(client)).toBeGreaterThanOrEqual(2);
    const rows = await runInTenantContext(client, { storeId: shop.storeId }, (tx) =>
      tx
        .select({ id: orders.id, status: orders.status })
        .from(orders)
        .where(inArray(orders.id, [lateCod.id, freshCod.id, lateTransfer.id, recentTransfer.id])),
    );
    const statuses = Object.fromEntries(rows.map((row) => [row.id, row.status]));
    expect(statuses).toEqual({
      [lateCod.id]: 'cancelled',
      [freshCod.id]: 'unconfirmed',
      [lateTransfer.id]: 'cancelled',
      [recentTransfer.id]: 'awaiting_payment',
    });
    expect(await readShopShirtReserved(shop)).toBe(before);
    const order = await findStoreOrder(client, owner.userId, shop.storeId, lateCod.id);
    expect(order.events.at(-1)).toMatchObject({ kind: 'cancelled', actorType: 'system' });
  });
});
