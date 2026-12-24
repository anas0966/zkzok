// Returns and refunds against the real test database (docs/tasks/P4-07-fulfillment-returns.md,
// P4-07b): a return asked, answered, received back into a location's stock and closed; what is
// refused (more than shipped, the wrong step, a location not the store's); refunds from lines,
// shipping or an amount typed, up to what was paid; a member with a refund limit records it
// awaiting approval, which only a member without one answers.
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
} from '../src/modules/inventory/index.ts';
import {
  approveOrderReturn,
  calculateRefundAmount,
  closeOrderReturn,
  createOrderFulfillment,
  createOrderRefund,
  createOrderReturn,
  resolveOrderRefund,
  findStoreReturn,
  listOrderFulfillmentLocations,
  listStoreReturns,
  rejectOrderReturn,
  markFulfillmentDelivered,
  markOrderReturnReceived,
  type StoreOrder,
} from '../src/modules/orders/index.ts';
import {
  catchOrderError,
  createOrderShop,
  placeShopConfirmedOrder,
  readOrderLineId,
  readShopOwner,
  readShopShirtLevel,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

let shop: OrderShop;
let owner: { userId: string; name: string };

/**
 * Places an order of two shirts and a card, and ships all of it from the warehouse.
 *
 * @returns The shipped order.
 */
async function placeShippedOrder(): Promise<StoreOrder> {
  const order = await placeShopConfirmedOrder(shop, [
    [shop.shirt, 2],
    [shop.card, 1],
  ]);
  return createOrderFulfillment(client, owner, shop.storeId, order.id, {
    locationId: shop.warehouseId,
    lines: order.lines.map((line) => ({ orderLineId: line.id, quantity: line.quantity })),
  });
}

/**
 * Places, ships and delivers a cash-on-delivery order, which makes it paid.
 *
 * @returns The paid order.
 */
async function placePaidOrder(): Promise<StoreOrder> {
  const shipped = await placeShippedOrder();
  const paid = await markFulfillmentDelivered(
    client,
    owner,
    shop.storeId,
    shipped.id,
    shipped.fulfillments[0]?.id ?? '',
  );
  expect(paid.paymentStatus).toBe('paid');
  return paid;
}

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createOrderShop();
  owner = readShopOwner(shop);
  await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
    locationId: shop.warehouseId,
    variantId: shop.shirt,
    delta: 30,
    reason: 'received',
  });
});

describe('calculateRefundAmount', () => {
  const lines = [{ quantity: 1, ofQuantity: 2, lineTotal: 10_000 }];

  it('adds the tax share when the tax is on top, and the shipping when chosen', () => {
    const order = { subtotal: 20_000, shipping: 3_000, tax: 2_000, taxIncluded: false };
    expect(calculateRefundAmount(order, lines, 0)).toEqual({ amount: 5_500, shipping: 0 });
    expect(calculateRefundAmount(order, lines, 3_000)).toEqual({ amount: 8_500, shipping: 3_000 });
  });

  it('adds no tax when the prices include it', () => {
    const order = { subtotal: 20_000, shipping: 0, tax: 1_500, taxIncluded: true };
    expect(calculateRefundAmount(order, lines, 0).amount).toBe(5_000);
  });
});

describe('returns', () => {
  it('asks, approves, receives into stock and closes a return', async () => {
    const order = await placeShippedOrder();
    const shirt = readOrderLineId(order, shop.shirt);
    const asked = await createOrderReturn(client, owner, shop.storeId, order.id, {
      lines: [{ orderLineId: shirt, quantity: 1 }],
      reason: ' Wrong size ',
    });
    const returnId = asked.returns[0]?.id ?? '';
    expect(asked.returns[0]).toMatchObject({ status: 'requested', reason: 'Wrong size' });
    expect(asked.lines.find((line) => line.id === shirt)?.returnedQuantity).toBe(1);
    // One shirt is left to come back, not two.
    expect(
      await catchOrderError(
        createOrderReturn(client, owner, shop.storeId, order.id, {
          lines: [{ orderLineId: shirt, quantity: 2 }],
          reason: 'More',
        }),
      ),
    ).toEqual(['VALIDATION', 'lines']);
    const target = { storeId: shop.storeId, orderId: order.id, returnId };
    expect((await catchOrderError(markOrderReturnReceived(client, owner, target, null)))[0]).toBe(
      'INVALID_STATE',
    );
    await approveOrderReturn(client, owner, target);
    expect(
      await catchOrderError(markOrderReturnReceived(client, owner, target, crypto.randomUUID())),
    ).toEqual(['VALIDATION', 'locationId']);
    const before = await readShopShirtLevel(shop);
    const received = await markOrderReturnReceived(client, owner, target, shop.warehouseId);
    expect(received.returns[0]).toMatchObject({
      status: 'received',
      restockLocationId: shop.warehouseId,
    });
    expect((await readShopShirtLevel(shop)).onHand).toBe(before.onHand + 1);
    const closed = await closeOrderReturn(client, owner, target);
    expect(closed.returns[0]?.status).toBe('closed');
    expect(closed.events.slice(-4).map((event) => event.kind)).toEqual([
      'returnCreated',
      'returnApproved',
      'returnReceived',
      'returnClosed',
    ]);
  });

  it('frees a declined return’s units, keeps damaged units out of stock, and refuses an unshipped order', async () => {
    const order = await placeShippedOrder();
    const shirt = readOrderLineId(order, shop.shirt);
    const all = { lines: [{ orderLineId: shirt, quantity: 2 }], reason: 'Changed mind' };
    const first = await createOrderReturn(client, owner, shop.storeId, order.id, all);
    const firstTarget = {
      storeId: shop.storeId,
      orderId: order.id,
      returnId: first.returns[0]?.id ?? '',
    };
    await rejectOrderReturn(client, owner, firstTarget);
    const second = await createOrderReturn(client, owner, shop.storeId, order.id, all);
    const target = {
      storeId: shop.storeId,
      orderId: order.id,
      returnId: second.returns[1]?.id ?? '',
    };
    await approveOrderReturn(client, owner, target);
    const before = await readShopShirtLevel(shop);
    await markOrderReturnReceived(client, owner, target, null);
    expect(await readShopShirtLevel(shop)).toEqual(before);
    const unshipped = await placeShopConfirmedOrder(shop, [[shop.card, 1]]);
    expect(
      (
        await catchOrderError(
          createOrderReturn(client, owner, shop.storeId, unshipped.id, {
            lines: [{ orderLineId: readOrderLineId(unshipped, shop.card), quantity: 1 }],
            reason: 'Never came',
          }),
        )
      )[0],
    ).toBe('INVALID_STATE');
  });
});

describe('the returns list and the shipping locations', () => {
  it('numbers returns in turn, lists them by status with counts, and reads one with its order', async () => {
    const order = await placeShippedOrder();
    const shirt = readOrderLineId(order, shop.shirt);
    const input = { lines: [{ orderLineId: shirt, quantity: 1 }], reason: 'Too big' };
    const first = await createOrderReturn(client, owner, shop.storeId, order.id, input);
    const second = await createOrderReturn(client, owner, shop.storeId, order.id, input);
    const [one, two] = second.returns;
    expect((two?.number ?? 0) - (one?.number ?? 0)).toBe(1);
    expect(first.returns[0]?.number).toBe(one?.number);
    const before = await listStoreReturns(client, owner.userId, shop.storeId, {
      status: 'requested',
    });
    expect(before.items.slice(0, 2).map((item) => item.number)).toEqual([two?.number, one?.number]);
    expect(before.items[0]).toMatchObject({
      orderNumber: order.number,
      reason: 'Too big',
      items: [{ title: expect.any(String) as unknown, quantity: 1 }],
    });
    expect(before.items[0]?.customerName.length).toBeGreaterThan(0);
    await approveOrderReturn(client, owner, {
      storeId: shop.storeId,
      orderId: order.id,
      returnId: two?.id ?? '',
    });
    const after = await listStoreReturns(client, owner.userId, shop.storeId, {
      status: 'approved',
    });
    expect(after.counts.requested).toBe(before.counts.requested - 1);
    expect(after.counts.approved).toBe(before.counts.approved + 1);
    expect(after.items.map((item) => item.id)).toContain(two?.id);
    const found = await findStoreReturn(client, owner.userId, shop.storeId, two?.id ?? '');
    expect(found).toMatchObject({ returnId: two?.id, order: { id: order.id } });
    expect(
      (
        await catchOrderError(
          findStoreReturn(client, owner.userId, shop.storeId, crypto.randomUUID()),
        )
      )[0],
    ).toBe('NOT_FOUND');
  });

  it('reads where an order can ship from, with its lines’ units there', async () => {
    const order = await placeShopConfirmedOrder(shop, [[shop.shirt, 1]]);
    const places = await listOrderFulfillmentLocations(
      client,
      owner.userId,
      shop.storeId,
      order.id,
    );
    const warehouse = places.find((place) => place.locationId === shop.warehouseId);
    const { onHand } = await readShopShirtLevel(shop);
    expect(warehouse?.lines).toEqual([{ orderLineId: readOrderLineId(order, shop.shirt), onHand }]);
    expect(warehouse?.name.length).toBeGreaterThan(0);
  });
});

describe('refunds', () => {
  it('pays back lines, then shipping once, then the rest, up to what was paid', async () => {
    const unpaid = await placeShippedOrder();
    expect(
      (
        await catchOrderError(
          createOrderRefund(client, owner, shop.storeId, unpaid.id, {
            amount: 100,
            method: 'cash',
            reason: 'Early',
          }),
        )
      )[0],
    ).toBe('INVALID_STATE');
    const order = await placePaidOrder();
    const shirt = order.lines.find((line) => line.variantId === shop.shirt);
    const expected = calculateRefundAmount(
      order.totals,
      [{ quantity: 1, ofQuantity: shirt?.quantity ?? 1, lineTotal: shirt?.lineTotal ?? 0 }],
      order.totals.shipping,
    );
    const once = await createOrderRefund(client, owner, shop.storeId, order.id, {
      lines: [{ orderLineId: shirt?.id ?? '', quantity: 1 }],
      includeShipping: true,
      method: 'bank_transfer',
      reason: 'Wrong size',
    });
    expect(once.refunds[0]).toMatchObject({
      status: 'completed',
      amount: expected.amount,
      shippingAmount: order.totals.shipping,
    });
    expect(once).toMatchObject({ paymentStatus: 'partially_refunded', refunded: expected.amount });
    expect(once.lines.find((line) => line.id === shirt?.id)?.refundedQuantity).toBe(1);
    expect(
      await catchOrderError(
        createOrderRefund(client, owner, shop.storeId, order.id, {
          includeShipping: true,
          method: 'cash',
          reason: 'Again',
        }),
      ),
    ).toEqual(['VALIDATION', 'includeShipping']);
    const left = order.totals.total - expected.amount;
    expect(
      await catchOrderError(
        createOrderRefund(client, owner, shop.storeId, order.id, {
          amount: left + 1,
          method: 'cash',
          reason: 'Too much',
        }),
      ),
    ).toEqual(['VALIDATION', 'amount']);
    const whole = await createOrderRefund(client, owner, shop.storeId, order.id, {
      amount: left,
      method: 'cash',
      reason: 'The rest',
    });
    expect(whole).toMatchObject({ paymentStatus: 'refunded', refunded: order.totals.total });
    expect(whole.events.at(-1)).toMatchObject({ kind: 'refunded', note: 'The rest' });
  });

  it('refuses a refund that does not read, of a return not its own, or of more units than left (P4-12)', async () => {
    const order = await placePaidOrder();
    const shirt = order.lines.find((line) => line.variantId === shop.shirt);
    const refuse = (input: Parameters<typeof createOrderRefund>[4]) =>
      catchOrderError(createOrderRefund(client, owner, shop.storeId, order.id, input));
    expect(await refuse({ amount: 100, method: 'card' as 'cash', reason: 'Card' })).toEqual([
      'VALIDATION',
      'method',
    ]);
    expect(
      await refuse({ amount: 100, method: 'cash', reason: 'Other', returnId: randomUUID() }),
    ).toEqual(['VALIDATION', 'returnId']);
    expect(
      await refuse({
        lines: [{ orderLineId: shirt?.id ?? '', quantity: (shirt?.quantity ?? 1) + 1 }],
        method: 'cash',
        reason: 'Too many',
      }),
    ).toEqual(['VALIDATION', 'lines']);
  });

  it('keeps a limited member’s refund awaiting an answer from a member without a limit', async () => {
    const order = await placePaidOrder();
    const support = {
      userId: await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'support'),
      name: 'Support',
    };
    const asked = await createOrderRefund(client, support, shop.storeId, order.id, {
      amount: 1_000,
      method: 'cash',
      reason: 'Late delivery',
    });
    expect(asked.refunds[0]?.status).toBe('pending_approval');
    expect(asked).toMatchObject({ paymentStatus: 'paid', refunded: 0 });
    expect(asked.events.at(-1)?.kind).toBe('refundRequested');
    const target = {
      storeId: shop.storeId,
      orderId: order.id,
      refundId: asked.refunds[0]?.id ?? '',
    };
    expect((await catchOrderError(resolveOrderRefund(client, support, target, true)))[0]).toBe(
      'FORBIDDEN',
    );
    const approved = await resolveOrderRefund(client, owner, target, true);
    expect(approved).toMatchObject({ paymentStatus: 'partially_refunded', refunded: 1_000 });
    expect(approved.refunds[0]).toMatchObject({ status: 'completed', decidedBy: owner.userId });
    expect((await catchOrderError(resolveOrderRefund(client, owner, target, false)))[0]).toBe(
      'INVALID_STATE',
    );
    const second = await createOrderRefund(client, support, shop.storeId, order.id, {
      amount: 500,
      method: 'cash',
      reason: 'Goodwill',
    });
    const declined = await resolveOrderRefund(
      client,
      owner,
      { ...target, refundId: second.refunds[1]?.id ?? '' },
      false,
    );
    expect(declined.refunds[1]?.status).toBe('declined');
    expect(declined.refunded).toBe(1_000);
    expect(declined.events.at(-1)?.kind).toBe('refundDeclined');
  });

  it('pays back the rest once when two refunds of it come at once', async () => {
    const order = await placePaidOrder();
    const input = { amount: order.totals.total, method: 'cash' as const, reason: 'All' };
    const outcomes = await Promise.allSettled([
      createOrderRefund(client, owner, shop.storeId, order.id, input),
      createOrderRefund(client, owner, shop.storeId, order.id, input),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
  });

  it('lets a member without the refunds area not refund', async () => {
    const order = await placePaidOrder();
    const accountant = await addMemberWithRole(
      shop.owner,
      shop.accountId,
      shop.storeId,
      'accountant',
    );
    const refused = await catchOrderError(
      createOrderRefund(
        client,
        { userId: accountant, name: 'Accountant' },
        shop.storeId,
        order.id,
        {
          amount: 100,
          method: 'cash',
          reason: 'No',
        },
      ),
    );
    expect(refused[0]).toBe('FORBIDDEN');
  });
});
