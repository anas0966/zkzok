/**
 * The phone home's reads (P6-03): the store's sales per period and the low-stock count.
 */
import { runInTenantContext } from '@zkzok/db';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyInventoryAdjustment,
  connectInventoryToCatalog,
  countStoreLowStock,
} from '../src/modules/inventory/index.ts';
import {
  buildSalesWindows,
  cancelOrder,
  orders,
  readStoreSales,
} from '../src/modules/orders/index.ts';
import { catchInventoryError } from './inventory-harness.ts';
import {
  catchOrderError,
  createOrderShop,
  placeShopConfirmedOrder,
  readShopOwner,
} from './order-harness.ts';
import { addMemberWithRole, client } from './store-harness.ts';

beforeAll(() => {
  connectInventoryToCatalog();
});

describe('the sales windows', () => {
  const now = new Date('2027-01-02T10:30:00Z');

  it('starts today at midnight in the merchant’s time zone, beside yesterday to the same hour', () => {
    const amman = buildSalesWindows('today', 'Asia/Amman', now);
    expect(amman.current).toEqual({ since: new Date('2027-01-01T21:00:00Z'), until: now });
    expect(amman.previous).toEqual({
      since: new Date('2026-12-31T21:00:00Z'),
      until: new Date('2027-01-01T10:30:00Z'),
    });
    expect(buildSalesWindows('today', 'America/New_York', now).current.since).toEqual(
      new Date('2027-01-02T05:00:00Z'),
    );
  });

  it('rolls 7 and 30 days back from now, the period before of the same length', () => {
    const week = buildSalesWindows('week', 'UTC', now);
    expect(week.current.since).toEqual(new Date('2026-12-26T10:30:00Z'));
    expect(week.previous).toEqual({
      since: new Date('2026-12-19T10:30:00Z'),
      until: new Date('2026-12-26T10:30:00Z'),
    });
    expect(buildSalesWindows('month', 'UTC', now).current.since).toEqual(
      new Date('2026-12-03T10:30:00Z'),
    );
  });

  it('refuses an unknown time zone', () => {
    expect(() => buildSalesWindows('today', 'Mars/Olympus', now)).toThrow(/VALIDATION: timeZone/u);
  });
});

describe('the store’s sales', () => {
  it('counts orders that were not cancelled, net of refunds, against the period before', async () => {
    const shop = await createOrderShop();
    const owner = readShopOwner(shop);
    const kept = await placeShopConfirmedOrder(shop, [[shop.card, 2]]);
    const older = await placeShopConfirmedOrder(shop, [[shop.card, 1]]);
    const cancelled = await placeShopConfirmedOrder(shop, [[shop.card, 1]]);
    await cancelOrder(client, owner, shop.storeId, cancelled.id, 'Changed mind');
    // One order from the previous week, and a refund on the kept one.
    await runInTenantContext(client, { storeId: shop.storeId }, async (tx) => {
      await tx
        .update(orders)
        .set({ createdAt: new Date(Date.now() - 10 * 86_400_000) })
        .where(eq(orders.id, older.id));
      await tx.update(orders).set({ refunded: 100 }).where(eq(orders.id, kept.id));
    });

    const [week] = await readStoreSales(client, shop.owner, shop.storeId, 'week', 'Asia/Amman');
    expect(week).toEqual({
      currency: kept.currency,
      orders: 1,
      sales: kept.totals.total - 100,
      previousOrders: 1,
      previousSales: older.totals.total,
      series: [0, 0, 0, 0, 0, 0, kept.totals.total - 100],
    });
    const [month] = await readStoreSales(client, shop.owner, shop.storeId, 'month', 'UTC');
    expect(month?.orders).toBe(2);
    expect(month?.previousOrders).toBe(0);
    expect(month?.series).toHaveLength(30);
    expect(month?.series[19]).toBe(older.totals.total);
  });

  it('is empty for a store with no orders, and hidden from other accounts', async () => {
    const shop = await createOrderShop();
    expect(await readStoreSales(client, shop.owner, shop.storeId, 'today', 'UTC')).toEqual([]);
    const stranger = await createOrderShop();
    expect(
      (
        await catchOrderError(readStoreSales(client, stranger.owner, shop.storeId, 'today', 'UTC'))
      )[0],
    ).toBe('NOT_FOUND');
  });
});

describe('the store’s low stock', () => {
  it('counts low or out variants across its locations, naming where most are', async () => {
    const shop = await createOrderShop();
    const before = await countStoreLowStock(client, shop.owner, shop.storeId);
    expect(before).toEqual({ count: 4, locationName: 'Amman Central' });
    // Each location holds an empty linen shirt and a low or empty shirt. Restocking the shirt in
    // Amman leaves the most in Dubai.
    await applyInventoryAdjustment(client, shop.owner, shop.storeId, {
      locationId: shop.warehouseId,
      variantId: shop.shirt,
      delta: 50,
      reason: 'received',
    });
    expect(await countStoreLowStock(client, shop.owner, shop.storeId)).toEqual({
      count: 3,
      locationName: 'Dubai 3PL',
    });
    const accountant = await addMemberWithRole(
      shop.owner,
      shop.accountId,
      shop.storeId,
      'accountant',
    );
    expect(
      (await catchInventoryError(countStoreLowStock(client, accountant, shop.storeId))).code,
    ).toBe('FORBIDDEN');
  });
});
