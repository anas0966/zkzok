// Shipping orders against the real test database (docs/tasks/P4-07-fulfillment-returns.md,
// P4-07a): part of an order ships from a location, its units leave that stock and their
// reservation is lifted; the rest ships later; what is refused (an unconfirmed order, more than
// is left, a location not the store's, stock that is gone, a cancellation once shipped); two
// shipments of the last unit at once; delivery, which makes a cash-on-delivery order paid.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
} from '../src/modules/inventory/index.ts';
import {
  cancelOrder,
  confirmOrderManually,
  createOrder,
  createOrderFulfillment,
  listStoreOrders,
  markFulfillmentDelivered,
  type PlaceOrderInput,
  type StoreOrder,
} from '../src/modules/orders/index.ts';
import {
  ORDER_DEPS,
  buildShopOrderInput,
  catchOrderError,
  createOrderShop,
  fillShopCart,
  readShopShirtLevel,
  type OrderShop,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

let shop: OrderShop;
let owner: { userId: string; name: string };

/**
 * Places an order in the test's shop and confirms it.
 *
 * @param lines - Variants and units.
 * @param change - What the order changes.
 * @returns The confirmed order.
 */
async function placeConfirmedOrder(
  lines: readonly [string, number][],
  change: Partial<PlaceOrderInput> = {},
): Promise<StoreOrder> {
  const token = await fillShopCart(shop, lines);
  const placed = await createOrder(
    ORDER_DEPS,
    shop.storeId,
    token,
    buildShopOrderInput(shop, change),
  );
  return confirmOrderManually(client, owner, shop.storeId, placed.orderId);
}

/**
 * Finds an order's line by its variant.
 *
 * @param order - The order.
 * @param variantId - The variant.
 * @returns The line's id.
 */
function readLineId(order: StoreOrder, variantId: string): string {
  return order.lines.find((line) => line.variantId === variantId)?.id ?? '';
}

beforeAll(async () => {
  connectInventoryToCatalog();
  shop = await createOrderShop();
  owner = { userId: shop.owner, name: 'Ahmad Odeh' };
  // Enough shirts for every test here.
  await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
    locationId: shop.warehouseId,
    variantId: shop.shirt,
    delta: 20,
    reason: 'received',
  });
});

describe('createOrderFulfillment', () => {
  it('ships part of an order, then the rest, moving its stock once', async () => {
    const before = await readShopShirtLevel(shop);
    const order = await placeConfirmedOrder([
      [shop.shirt, 2],
      [shop.card, 1],
    ]);
    expect(await readShopShirtLevel(shop)).toEqual({ ...before, reserved: before.reserved + 2 });
    const shirtLine = readLineId(order, shop.shirt);
    const partial = await createOrderFulfillment(client, owner, shop.storeId, order.id, {
      locationId: shop.warehouseId,
      lines: [{ orderLineId: shirtLine, quantity: 1 }],
      carrier: ' Aramex ',
      trackingNumber: 'AX123',
    });
    expect(partial.fulfillmentStatus).toBe('partial');
    expect(partial.lines.find((line) => line.id === shirtLine)?.fulfilledQuantity).toBe(1);
    expect(partial.fulfillments).toMatchObject([
      {
        carrier: 'Aramex',
        trackingNumber: 'AX123',
        status: 'shipped',
        locationId: shop.warehouseId,
      },
    ]);
    expect(partial.events.at(-1)).toMatchObject({ kind: 'fulfilled', note: 'Aramex · AX123' });
    expect(await readShopShirtLevel(shop)).toEqual({
      onHand: before.onHand - 1,
      reserved: before.reserved + 1,
    });
    const listed = await listStoreOrders(client, owner.userId, shop.storeId, {
      tab: 'unfulfilled',
    });
    expect(listed.items.map((item) => item.id)).toContain(order.id);
    const done = await createOrderFulfillment(client, owner, shop.storeId, order.id, {
      locationId: shop.warehouseId,
      lines: [
        { orderLineId: shirtLine, quantity: 1 },
        { orderLineId: readLineId(order, shop.card), quantity: 1 },
      ],
    });
    expect(done.fulfillmentStatus).toBe('fulfilled');
    expect(done.fulfillments).toHaveLength(2);
    expect(await readShopShirtLevel(shop)).toEqual({
      onHand: before.onHand - 2,
      reserved: before.reserved,
    });
    // Nothing is left to ship, and a shipped order is not cancelled.
    expect(
      await catchOrderError(
        createOrderFulfillment(client, owner, shop.storeId, order.id, {
          locationId: shop.warehouseId,
          lines: [{ orderLineId: shirtLine, quantity: 1 }],
        }),
      ),
    ).toEqual(['VALIDATION', 'lines']);
    expect((await catchOrderError(cancelOrder(client, owner, shop.storeId, order.id, '')))[0]).toBe(
      'INVALID_STATE',
    );
  });

  it('refuses an unconfirmed order, a location not the store’s, and stock that is gone', async () => {
    const token = await fillShopCart(shop, [[shop.shirt, 1]]);
    const placed = await createOrder(ORDER_DEPS, shop.storeId, token, buildShopOrderInput(shop));
    const unconfirmed = await catchOrderError(
      createOrderFulfillment(client, owner, shop.storeId, placed.orderId, {
        locationId: shop.warehouseId,
        lines: [{ orderLineId: crypto.randomUUID(), quantity: 1 }],
      }),
    );
    expect(unconfirmed[0]).toBe('INVALID_STATE');
    const order = await confirmOrderManually(client, owner, shop.storeId, placed.orderId);
    const line = readLineId(order, shop.shirt);
    expect(
      await catchOrderError(
        createOrderFulfillment(client, owner, shop.storeId, order.id, {
          locationId: crypto.randomUUID(),
          lines: [{ orderLineId: line, quantity: 1 }],
        }),
      ),
    ).toEqual(['VALIDATION', 'locationId']);
    // The shirts are counted away (damaged) after the order reserved one.
    const { onHand } = await readShopShirtLevel(shop);
    await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
      locationId: shop.warehouseId,
      variantId: shop.shirt,
      delta: -onHand,
      reason: 'damaged',
    });
    try {
      expect(
        await catchOrderError(
          createOrderFulfillment(client, owner, shop.storeId, order.id, {
            locationId: shop.warehouseId,
            lines: [{ orderLineId: line, quantity: 1 }],
          }),
        ),
      ).toEqual(['OUT_OF_STOCK', shop.shirt]);
    } finally {
      await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
        locationId: shop.warehouseId,
        variantId: shop.shirt,
        delta: onHand,
        reason: 'received',
      });
    }
  });

  it('ships the last unit once when two shipments come at once', async () => {
    const order = await placeConfirmedOrder([[shop.shirt, 1]]);
    const input = {
      locationId: shop.warehouseId,
      lines: [{ orderLineId: readLineId(order, shop.shirt), quantity: 1 }],
    };
    const outcomes = await Promise.allSettled([
      createOrderFulfillment(client, owner, shop.storeId, order.id, input),
      createOrderFulfillment(client, owner, shop.storeId, order.id, input),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
  });

  it('lets a viewer not ship', async () => {
    const order = await placeConfirmedOrder([[shop.card, 1]]);
    const viewer = await addMemberWithRole(shop.owner, shop.accountId, shop.storeId, 'support');
    const refused = await catchOrderError(
      createOrderFulfillment(client, { userId: viewer, name: 'Support' }, shop.storeId, order.id, {
        locationId: shop.warehouseId,
        lines: [{ orderLineId: readLineId(order, shop.card), quantity: 1 }],
      }),
    );
    expect(refused[0]).toBe('FORBIDDEN');
  });
});

describe('markFulfillmentDelivered', () => {
  it('makes a cash-on-delivery order paid once everything is delivered', async () => {
    const order = await placeConfirmedOrder([[shop.card, 2]]);
    const line = readLineId(order, shop.card);
    const first = await createOrderFulfillment(client, owner, shop.storeId, order.id, {
      locationId: shop.warehouseId,
      lines: [{ orderLineId: line, quantity: 1 }],
    });
    const firstShipment = first.fulfillments[0]?.id ?? '';
    const delivered = await markFulfillmentDelivered(
      client,
      owner,
      shop.storeId,
      order.id,
      firstShipment,
    );
    expect(delivered.paymentStatus).toBe('pending');
    expect(delivered.fulfillments[0]).toMatchObject({
      status: 'delivered',
      deliveredAt: expect.any(Date) as unknown,
    });
    const second = await createOrderFulfillment(client, owner, shop.storeId, order.id, {
      locationId: shop.warehouseId,
      lines: [{ orderLineId: line, quantity: 1 }],
    });
    const paid = await markFulfillmentDelivered(
      client,
      owner,
      shop.storeId,
      order.id,
      second.fulfillments[1]?.id ?? '',
    );
    expect(paid.paymentStatus).toBe('paid');
    expect(paid.events.slice(-2).map((event) => event.kind)).toEqual(['delivered', 'markedPaid']);
    expect(
      (
        await catchOrderError(
          markFulfillmentDelivered(client, owner, shop.storeId, order.id, firstShipment),
        )
      )[0],
    ).toBe('INVALID_STATE');
    expect(
      (
        await catchOrderError(
          markFulfillmentDelivered(client, owner, shop.storeId, order.id, crypto.randomUUID()),
        )
      )[0],
    ).toBe('NOT_FOUND');
  });
});
