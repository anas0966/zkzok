/**
 * Shipments followed by their carrier (P5-08): a tracking update moves a shipment bought with
 * a label (an older event than the last one is left alone, and "delivered" delivers it as a
 * member would), a remittance marks the cash-on-delivery shipments its carrier paid for, and the
 * payouts page reads the cash the couriers collected and have not remitted yet. The updates come
 * from the shipping module's webhook, as the system.
 * @module orders
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { CarrierRemittance, ShipmentTrackingStatus } from '@zkzok/app-sdk/shipping';
import { resolveStoreAreaScope } from '../permissions/index.ts';
import { OrderError } from './errors.ts';
import { markLockedFulfillmentDelivered } from './fulfillment.ts';
import { orderFulfillments, orders } from './schema.ts';

/** A tracking update from a shipment's carrier. */
export interface ShipmentTrackingInput {
  readonly appId: string;
  readonly shipmentRef: string;
  readonly status: ShipmentTrackingStatus;
  readonly occurredAt: Date;
}

/** A cash-on-delivery shipment as the payouts page lists it (screen 70). */
export interface CodShipmentRecord {
  readonly fulfillmentId: string;
  readonly orderId: string;
  readonly orderNumber: number;
  readonly carrier: string | null;
  readonly trackingNumber: string | null;
  /** The cash the courier collects, in the order currency's minor unit. */
  readonly amount: number;
  readonly currency: string;
  readonly deliveredAt: Date | null;
  readonly remittedAt: Date | null;
  readonly remittanceBatch: string | null;
}

/** The couriers' cash for the payouts page: what waits, per currency, and the latest. */
export interface CodRemittanceOverview {
  /** Delivered (so collected) and not remitted yet, per currency. */
  readonly waiting: readonly {
    readonly currency: string;
    readonly amount: number;
    readonly count: number;
  }[];
  /** The latest 50 cash-on-delivery shipments, newest first. */
  readonly shipments: readonly CodShipmentRecord[];
}

/**
 * Applies a carrier's tracking update to the shipment it names: its state and when, unless an
 * update that happened later came first; "delivered" delivers the shipment (and pays a
 * cash-on-delivery order delivered whole). An unknown shipment is left alone.
 *
 * @param client - The database client.
 * @param storeId - The store, from the webhook's address.
 * @param update - The app, the carrier's shipment, its state and when.
 * @returns Whether a shipment changed.
 * @see markLockedFulfillmentDelivered - delivery.
 */
export async function applyShipmentTracking(
  client: DatabaseClient,
  storeId: string,
  update: ShipmentTrackingInput,
): Promise<boolean> {
  return runInTenantContext(client, { storeId }, async (tx) => {
    const [shipment] = await tx
      .select()
      .from(orderFulfillments)
      .where(
        and(
          eq(orderFulfillments.carrierAppId, update.appId),
          eq(orderFulfillments.shipmentRef, update.shipmentRef),
        ),
      );
    if (!shipment) return false;
    if (shipment.trackingUpdatedAt && shipment.trackingUpdatedAt > update.occurredAt) {
      return false;
    }
    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, shipment.orderId))
      .for('update');
    if (!order) return false;
    await tx
      .update(orderFulfillments)
      .set({ trackingStatus: update.status, trackingUpdatedAt: update.occurredAt })
      .where(eq(orderFulfillments.id, shipment.id));
    if (update.status === 'delivered') {
      await markLockedFulfillmentDelivered(tx, order, shipment.id, { type: 'system' });
    }
    return true;
  });
}

/**
 * Marks the cash-on-delivery shipments a carrier's remittance pays for: the batch, the amount
 * of each and when. Applying the same remittance again changes nothing.
 *
 * @param client - The database client.
 * @param storeId - The store, from the webhook's address.
 * @param remittance - The app, the batch and its shipments.
 * @returns How many of the store's shipments it named.
 */
export async function applyShipmentRemittance(
  client: DatabaseClient,
  storeId: string,
  remittance: CarrierRemittance & { readonly appId: string },
): Promise<number> {
  if (remittance.shipments.length === 0) return 0;
  return runInTenantContext(client, { storeId }, async (tx) => {
    let marked = 0;
    for (const paid of remittance.shipments) {
      const updated = await tx
        .update(orderFulfillments)
        .set({
          remittedAt: remittance.remittedAt,
          remittanceBatch: remittance.batchRef,
          remittedAmount: paid.amount,
        })
        .where(
          and(
            eq(orderFulfillments.carrierAppId, remittance.appId),
            eq(orderFulfillments.shipmentRef, paid.shipmentRef),
            isNotNull(orderFulfillments.codAmount),
          ),
        )
        .returning({ id: orderFulfillments.id });
      marked += updated.length;
    }
    return marked;
  });
}

/**
 * Reads the couriers' cash for the payouts page (screen 70): what was delivered and not
 * remitted yet, per currency, and the latest cash-on-delivery shipments.
 *
 * @param client - The database client.
 * @param userId - Who asks (payouts: view).
 * @param storeId - The store.
 * @returns The overview.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readCodRemittanceOverview(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<CodRemittanceOverview> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'payouts', 'view');
  if (typeof scope === 'string') {
    throw new OrderError(scope === 'FORBIDDEN' ? 'FORBIDDEN' : 'NOT_FOUND');
  }
  return runInTenantContext(client, scope.context, async (tx) => {
    const rows = await tx
      .select({
        fulfillmentId: orderFulfillments.id,
        orderId: orderFulfillments.orderId,
        orderNumber: orders.number,
        carrier: orderFulfillments.carrier,
        trackingNumber: orderFulfillments.trackingNumber,
        amount: orderFulfillments.codAmount,
        currency: orders.currency,
        status: orderFulfillments.status,
        deliveredAt: orderFulfillments.deliveredAt,
        remittedAt: orderFulfillments.remittedAt,
        remittanceBatch: orderFulfillments.remittanceBatch,
      })
      .from(orderFulfillments)
      .innerJoin(orders, eq(orders.id, orderFulfillments.orderId))
      .where(isNotNull(orderFulfillments.codAmount))
      .orderBy(desc(orderFulfillments.createdAt));
    const waiting = new Map<string, { amount: number; count: number }>();
    for (const row of rows) {
      if (row.status !== 'delivered' || row.remittedAt) continue;
      const sum = waiting.get(row.currency) ?? { amount: 0, count: 0 };
      sum.amount += row.amount ?? 0;
      sum.count += 1;
      waiting.set(row.currency, sum);
    }
    return {
      waiting: [...waiting].map(([currency, sum]) => ({ currency, ...sum })),
      shipments: rows.slice(0, 50).map((row) => ({
        fulfillmentId: row.fulfillmentId,
        orderId: row.orderId,
        orderNumber: row.orderNumber,
        carrier: row.carrier,
        trackingNumber: row.trackingNumber,
        amount: row.amount ?? 0,
        currency: row.currency,
        deliveredAt: row.deliveredAt,
        remittedAt: row.remittedAt,
        remittanceBatch: row.remittanceBatch,
      })),
    };
  });
}
