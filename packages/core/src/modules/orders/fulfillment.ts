/**
 * Shipping an order (P4-07; screen 57): units of its lines leave one of the store's
 * locations, their reservation is lifted wherever it was held, the carrier and tracking number
 * are kept as typed, and each shipment is later marked delivered. A cash-on-delivery order
 * delivered whole is paid: its cash was collected. Each shipment locks its order, so two at
 * once never ship more than was ordered.
 * @module orders
 */
import type { ShippingAddress } from '@zkzok/app-sdk/shipping';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordOutboxEvent } from '../events/index.ts';
import {
  InventoryError,
  applyOnHandChange,
  listStockLocationIds,
  readStockLocationAddress,
  readVariantsOnHandByLocation,
  releaseOrderStock,
} from '../inventory/index.ts';
import {
  ShippingError,
  cancelShippingLabel,
  requestShipmentLabelQuotes,
  requestShippingLabel,
  type CarrierLabelQuote,
  type PurchasedShippingLabel,
  type ShippingCarrierDependencies,
} from '../shipping/index.ts';
import {
  collectStoreOrder,
  requireOrdersAccess,
  type OrderMember,
  type StoreOrder,
} from './admin.ts';
import { OrderError } from './errors.ts';
import { MAX_TRACKING_LENGTH, describeFulfillmentStatus } from './rules.ts';
import {
  orderAllocations,
  orderFulfillmentLines,
  orderFulfillments,
  orderLines,
  orders,
} from './schema.ts';
import { recordOrderEvent } from './timeline.ts';

/** A shipment as the admin sends it. */
const FULFILLMENT_INPUT = z.object({
  locationId: z.uuid(),
  lines: z
    .array(z.object({ orderLineId: z.uuid(), quantity: z.number().int().min(1).max(10_000) }))
    .min(1)
    .max(100),
  carrier: z.string().trim().max(MAX_TRACKING_LENGTH).optional(),
  trackingNumber: z.string().trim().max(MAX_TRACKING_LENGTH).optional(),
  /** A label bought from a connected shipping app instead (P5-08): its carrier and number. */
  label: z
    .object({
      appId: z.string(),
      service: z.string(),
      packageId: z.uuid().nullish(),
      weightGrams: z.number().int(),
      idempotencyKey: z.string().min(16).max(100),
    })
    .optional(),
  /** Whether the customer is told (the shipped message); yes unless the merchant says no. */
  notifyCustomer: z.boolean().optional(),
});

export type OrderFulfillmentInput = z.input<typeof FULFILLMENT_INPUT>;

/**
 * Lifts the reservation of a line's shipped units: from its allocations, the shipping
 * location's first, then the others, lowering each and giving its reserved units back.
 *
 * @param tx - The shipment's transaction.
 * @param storeId - The store.
 * @param line - The line's id and variant.
 * @param units - The units shipped.
 * @param locationId - Where they left from.
 * @returns Resolves once lifted.
 */
async function releaseShippedReservation(
  tx: TenantTransaction,
  storeId: string,
  line: { readonly id: string; readonly variantId: string },
  units: number,
  locationId: string,
): Promise<void> {
  const held = await tx
    .select()
    .from(orderAllocations)
    .where(eq(orderAllocations.orderLineId, line.id))
    .for('update');
  held.sort((a, b) => Number(b.locationId === locationId) - Number(a.locationId === locationId));
  let remaining = units;
  for (const allocation of held) {
    if (remaining === 0) break;
    const take = Math.min(remaining, allocation.quantity);
    remaining -= take;
    await releaseOrderStock(tx, storeId, [
      { variantId: line.variantId, locationId: allocation.locationId, quantity: take },
    ]);
    const where = and(
      eq(orderAllocations.orderLineId, line.id),
      eq(orderAllocations.locationId, allocation.locationId),
    );
    if (take === allocation.quantity) await tx.delete(orderAllocations).where(where);
    else
      await tx
        .update(orderAllocations)
        .set({ quantity: sql`${orderAllocations.quantity} - ${take}` })
        .where(where);
  }
}

/**
 * Reads what a label of an order's shipment needs (P5-08): the order (confirmed), the
 * location's address it leaves from, the order's address, and the cash the courier collects
 * on a cash-on-delivery order not paid yet (what earlier shipments did not already collect).
 *
 * @param client - The database client.
 * @param context - The store's context.
 * @param target - The store, order and location.
 * @param target.storeId - The store.
 * @param target.orderId - The order.
 * @param target.locationId - Where it leaves from.
 * @returns The facts.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE`, `VALIDATION` (`locationId`).
 */
async function readShipmentLabelFacts(
  client: DatabaseClient,
  context: Parameters<typeof runInTenantContext>[1],
  target: { readonly storeId: string; readonly orderId: string; readonly locationId: string },
): Promise<{
  readonly order: typeof orders.$inferSelect;
  readonly origin: ShippingAddress;
  readonly destination: ShippingAddress;
  readonly codAmount: number | null;
}> {
  const { storeId, orderId, locationId } = target;
  const facts = await runInTenantContext(client, context, async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!order) throw new OrderError('NOT_FOUND');
    if (order.status !== 'confirmed') throw new OrderError('INVALID_STATE');
    const location = await readStockLocationAddress(tx, storeId, locationId);
    if (!location) throw new OrderError('VALIDATION', 'locationId');
    const [collected] = await tx
      .select({
        amount: sql<number>`coalesce(sum(${orderFulfillments.codAmount}), 0)`.mapWith(Number),
      })
      .from(orderFulfillments)
      .where(eq(orderFulfillments.orderId, orderId));
    return { order, location, collected: collected?.amount ?? 0 };
  });
  const { order, location } = facts;
  const owed =
    order.paymentMethod === 'cod' && order.paymentStatus === 'pending'
      ? Math.max(0, order.total - facts.collected)
      : 0;
  const address = order.shippingAddress;
  return {
    order,
    origin: { country: location.country, region: null, city: location.city, postalCode: null },
    destination: {
      country: address.country,
      region: address.region,
      city: address.city,
      postalCode: address.postalCode,
    },
    codAmount: owed > 0 ? owed : null,
  };
}

/**
 * Prices a shipment's label with each of the store's connected carriers (screen 57): the
 * chosen box at the typed weight, from the location to the order's address.
 *
 * @param client - The database client.
 * @param userId - Who asks (orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param parcel - Where it leaves from, the box and the weight.
 * @param shipping - The carrier services.
 * @returns Each carrier's services and prices, with the cash the courier would collect.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `INVALID_STATE`, `VALIDATION` (`locationId`,
 *   `weightGrams`).
 * @see requestShipmentLabelQuotes - the carriers' quotes.
 */
export async function readOrderLabelQuotes(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  orderId: string,
  parcel: {
    readonly locationId: string;
    readonly packageId: string | null;
    readonly weightGrams: number;
  },
  shipping: ShippingCarrierDependencies,
): Promise<{ readonly codAmount: number | null; readonly quotes: readonly CarrierLabelQuote[] }> {
  const context = await requireOrdersAccess(client, userId, storeId, 'edit');
  if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(parcel.locationId).success) {
    throw new OrderError('NOT_FOUND');
  }
  const facts = await readShipmentLabelFacts(client, context, {
    storeId,
    orderId,
    locationId: parcel.locationId,
  });
  try {
    const quotes = await requestShipmentLabelQuotes(shipping, storeId, {
      packageId: parcel.packageId,
      weightGrams: parcel.weightGrams,
      origin: facts.origin,
      destination: facts.destination,
      currency: facts.order.currency,
      codAmount: facts.codAmount,
    });
    return { codAmount: facts.codAmount, quotes };
  } catch (error) {
    if (error instanceof ShippingError) {
      throw new OrderError('VALIDATION', error.field ?? 'weightGrams');
    }
    throw error;
  }
}

/** A label bought for a shipment, as the shipment keeps it. */
type ShipmentLabel = PurchasedShippingLabel & { readonly codAmount: number | null };

/**
 * Buys the label of a shipment before it is saved (P5-08): from the location's address to the
 * order's, with the cash the courier collects on a cash-on-delivery order not paid yet (what
 * earlier shipments did not already collect).
 *
 * @param client - The database client.
 * @param context - The store's context.
 * @param shipping - The carrier services.
 * @param target - The store, order and location.
 * @param target.storeId - The store.
 * @param target.orderId - The order.
 * @param target.locationId - Where it leaves from.
 * @param label - The app, service, box, weight and key.
 * @returns The label.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE`, `VALIDATION` (`locationId`, `label…`),
 *   `CARRIER_FAILED`.
 * @see requestShippingLabel - the purchase.
 */
async function requestShipmentLabel(
  client: DatabaseClient,
  context: Parameters<typeof runInTenantContext>[1],
  shipping: ShippingCarrierDependencies,
  target: { readonly storeId: string; readonly orderId: string; readonly locationId: string },
  label: NonNullable<z.infer<typeof FULFILLMENT_INPUT>['label']>,
): Promise<ShipmentLabel> {
  const { storeId } = target;
  const { order, origin, destination, codAmount } = await readShipmentLabelFacts(
    client,
    context,
    target,
  );
  const address = order.shippingAddress;
  try {
    const bought = await requestShippingLabel(shipping, storeId, {
      appId: label.appId,
      service: label.service,
      packageId: label.packageId ?? null,
      weightGrams: label.weightGrams,
      origin,
      destination,
      recipient: {
        name: `${address.firstName} ${address.lastName}`.trim(),
        phone: address.phone,
        address: [address.address1, address.address2].filter(Boolean).join(', '),
      },
      reference: `#${String(order.number)}`,
      currency: order.currency,
      codAmount,
      idempotencyKey: label.idempotencyKey,
    });
    return { ...bought, codAmount };
  } catch (error) {
    if (!(error instanceof ShippingError)) throw error;
    if (error.code === 'CARRIER_FAILED') throw new OrderError('CARRIER_FAILED');
    throw new OrderError('VALIDATION', error.field ? `label.${error.field}` : 'label');
  }
}

/**
 * Ships units of a confirmed order from one of the store's locations: each line up to what is
 * left to ship; a counted line's units leave that location's stock (a `fulfilled` movement)
 * and their reservation is lifted; the order's fulfilment status follows, and
 * `order.fulfilled` is recorded.
 *
 * @param client - The database client.
 * @param member - Who ships (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The location, the units per line, and the carrier and tracking number typed,
 *   or a label to buy from a shipping app (P5-08); and whether the customer is told.
 * @param shipping - The carrier services, for a label.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`; `VALIDATION` naming the field
 *   (`locationId` for a location not the store's, `lines` for more than is left);
 *   `INVALID_STATE` (not confirmed); `OUT_OF_STOCK` naming the variant (not enough there).
 */
export async function createOrderFulfillment(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  input: OrderFulfillmentInput,
  shipping?: ShippingCarrierDependencies,
): Promise<StoreOrder> {
  const parsed = FULFILLMENT_INPUT.safeParse(input);
  if (!parsed.success) {
    throw new OrderError('VALIDATION', String(parsed.error.issues[0]?.path[0] ?? 'input'));
  }
  const { locationId } = parsed.data;
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  if (!z.uuid().safeParse(orderId).success) throw new OrderError('NOT_FOUND');
  if (parsed.data.label && !shipping) throw new OrderError('VALIDATION', 'label');
  // The label is bought first (the carrier is outside the transaction), and cancelled when the
  // shipment is not saved.
  const label =
    parsed.data.label && shipping
      ? await requestShipmentLabel(
          client,
          context,
          shipping,
          { storeId, orderId, locationId },
          parsed.data.label,
        )
      : null;
  const carrier = label ? label.appName : parsed.data.carrier;
  const trackingNumber = label ? label.trackingNumber : parsed.data.trackingNumber;
  try {
    return await runInTenantContext(client, context, async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!order) throw new OrderError('NOT_FOUND');
      if (order.status !== 'confirmed') throw new OrderError('INVALID_STATE');
      if (!(await listStockLocationIds(tx, storeId, [locationId])).has(locationId)) {
        throw new OrderError('VALIDATION', 'locationId');
      }
      const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, orderId));
      const shipped = await tx
        .select({
          orderLineId: orderFulfillmentLines.orderLineId,
          quantity: sql<number>`sum(${orderFulfillmentLines.quantity})`.mapWith(Number),
        })
        .from(orderFulfillmentLines)
        .where(
          inArray(
            orderFulfillmentLines.orderLineId,
            lines.map((line) => line.id),
          ),
        )
        .groupBy(orderFulfillmentLines.orderLineId);
      const counted = new Set(
        (
          await tx
            .select({ orderLineId: orderAllocations.orderLineId })
            .from(orderAllocations)
            .where(
              inArray(
                orderAllocations.orderLineId,
                lines.map((line) => line.id),
              ),
            )
        ).map((row) => row.orderLineId),
      );
      const shippedByLine = new Map(shipped.map((row) => [row.orderLineId, row.quantity]));
      const requested = new Map<string, number>();
      for (const item of parsed.data.lines) {
        requested.set(item.orderLineId, (requested.get(item.orderLineId) ?? 0) + item.quantity);
      }
      for (const [lineId, units] of requested) {
        const line = lines.find((candidate) => candidate.id === lineId);
        if (!line || units > line.quantity - (shippedByLine.get(lineId) ?? 0)) {
          throw new OrderError('VALIDATION', 'lines');
        }
      }
      const [shipment] = await tx
        .insert(orderFulfillments)
        .values({
          orderId,
          storeId,
          locationId,
          carrier: carrier?.length ? carrier : null,
          trackingNumber: trackingNumber?.length ? trackingNumber : null,
          ...(label
            ? {
                carrierAppId: label.appId,
                shipmentRef: label.shipmentRef,
                trackingUrl: label.trackingUrl,
                labelUrl: label.labelUrl,
                labelCost: label.cost,
                trackingStatus: 'labelCreated' as const,
                trackingUpdatedAt: new Date(),
                codAmount: label.codAmount,
              }
            : {}),
        })
        .returning();
      if (!shipment) throw new Error('The shipment was not saved.');
      for (const [lineId, units] of requested) {
        const line = lines.find((candidate) => candidate.id === lineId);
        if (!line) continue;
        await tx
          .insert(orderFulfillmentLines)
          .values({ fulfillmentId: shipment.id, orderLineId: lineId, storeId, quantity: units });
        if (!counted.has(lineId)) continue;
        await releaseShippedReservation(tx, storeId, line, units, locationId);
        await applyOnHandChange(
          tx,
          { accountId: context.accountId, locationId, storeId, variantId: line.variantId },
          {
            delta: -units,
            reason: 'fulfilled',
            note: `#${String(order.number)}`,
            actorUserId: member.userId,
          },
          line.variantId,
        );
      }
      const fulfillmentStatus = describeFulfillmentStatus(
        lines.map((line) => ({
          quantity: line.quantity,
          fulfilledQuantity: (shippedByLine.get(line.id) ?? 0) + (requested.get(line.id) ?? 0),
        })),
      );
      await tx.update(orders).set({ fulfillmentStatus }).where(eq(orders.id, orderId));
      await recordOrderEvent(tx, {
        orderId,
        storeId,
        kind: 'fulfilled',
        actor: { type: 'member', ...member },
        note: [carrier, trackingNumber].filter(Boolean).join(' · ') || null,
      });
      await recordOutboxEvent(tx, storeId, {
        kind: 'order.fulfilled',
        payload: {
          orderId,
          number: order.number,
          fulfillmentId: shipment.id,
          fulfillmentStatus,
          notify: parsed.data.notifyCustomer ?? true,
        },
      });
      return collectStoreOrder(tx, orderId);
    });
  } catch (error) {
    if (label && shipping) {
      await cancelShippingLabel(shipping, storeId, label.appId, label.shipmentRef);
    }
    if (error instanceof InventoryError && error.code === 'INSUFFICIENT_STOCK') {
      throw new OrderError('OUT_OF_STOCK', error.field);
    }
    throw error;
  }
}

/**
 * Marks a shipment delivered. When every shipment of a fully shipped order is delivered, a
 * cash-on-delivery order not yet paid becomes paid (`order.paid`): its cash was collected.
 *
 * @param client - The database client.
 * @param member - Who marks it (needs orders: edit).
 * @param storeId - The store.
 * @param orderId - The order.
 * @param fulfillmentId - The shipment.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE` (already delivered).
 */
export async function markFulfillmentDelivered(
  client: DatabaseClient,
  member: OrderMember,
  storeId: string,
  orderId: string,
  fulfillmentId: string,
): Promise<StoreOrder> {
  const context = await requireOrdersAccess(client, member.userId, storeId, 'edit');
  if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(fulfillmentId).success) {
    throw new OrderError('NOT_FOUND');
  }
  return runInTenantContext(client, context, async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw new OrderError('NOT_FOUND');
    const delivered = await markLockedFulfillmentDelivered(tx, order, fulfillmentId, {
      type: 'member',
      ...member,
    });
    if (!delivered) {
      const [exists] = await tx
        .select({ id: orderFulfillments.id })
        .from(orderFulfillments)
        .where(
          and(eq(orderFulfillments.id, fulfillmentId), eq(orderFulfillments.orderId, orderId)),
        );
      throw new OrderError(exists ? 'INVALID_STATE' : 'NOT_FOUND');
    }
    return collectStoreOrder(tx, orderId);
  });
}

/**
 * Marks a shipment of a locked order delivered, by a member or by its carrier's tracking
 * (P5-08). When every shipment of a fully shipped order is delivered, a cash-on-delivery order
 * not yet paid becomes paid (`order.paid`): its cash was collected.
 *
 * @param tx - The store's transaction, holding the order's lock.
 * @param order - The order.
 * @param fulfillmentId - The shipment.
 * @param actor - Who: a member, or the system for a carrier's event.
 * @returns Whether the shipment was waiting and is now delivered.
 * @see markFulfillmentDelivered - by a member.
 */
export async function markLockedFulfillmentDelivered(
  tx: TenantTransaction,
  order: typeof orders.$inferSelect,
  fulfillmentId: string,
  actor: Parameters<typeof recordOrderEvent>[1]['actor'],
): Promise<boolean> {
  const { id: orderId, storeId } = order;
  const [delivered] = await tx
    .update(orderFulfillments)
    .set({ status: 'delivered', deliveredAt: new Date() })
    .where(
      and(
        eq(orderFulfillments.id, fulfillmentId),
        eq(orderFulfillments.orderId, orderId),
        eq(orderFulfillments.status, 'shipped'),
      ),
    )
    .returning({ id: orderFulfillments.id });
  if (!delivered) return false;
  await recordOrderEvent(tx, { orderId, storeId, kind: 'delivered', actor });
  await recordOutboxEvent(tx, storeId, {
    kind: 'order.delivered',
    payload: { orderId, number: order.number, fulfillmentId },
  });
  const [waiting] = await tx
    .select({ id: orderFulfillments.id })
    .from(orderFulfillments)
    .where(and(eq(orderFulfillments.orderId, orderId), eq(orderFulfillments.status, 'shipped')));
  const collected =
    !waiting &&
    order.fulfillmentStatus === 'fulfilled' &&
    order.paymentMethod === 'cod' &&
    order.paymentStatus === 'pending';
  if (collected) {
    await tx.update(orders).set({ paymentStatus: 'paid' }).where(eq(orders.id, orderId));
    await recordOrderEvent(tx, { orderId, storeId, kind: 'markedPaid', actor });
    await recordOutboxEvent(tx, storeId, {
      kind: 'order.paid',
      payload: { orderId, number: order.number },
    });
  }
  return true;
}

/** Where an order can ship from: a location, with each line's units on hand there. */
export interface OrderFulfillmentLocation {
  readonly locationId: string;
  readonly name: string;
  readonly lines: readonly { readonly orderLineId: string; readonly onHand: number | null }[];
}

/**
 * Reads where an order can ship from (screen 57): the store's locations in priority order, with
 * each line's units on hand there (`null` for a variant that counts no stock there).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs orders: view).
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The locations.
 * @throws OrderError `NOT_FOUND`, `FORBIDDEN`.
 * @see readVariantsOnHandByLocation - the units, from inventory.
 */
export async function listOrderFulfillmentLocations(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  orderId: string,
): Promise<OrderFulfillmentLocation[]> {
  const context = await requireOrdersAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, context, async (tx) => {
    const order = await collectStoreOrder(tx, orderId);
    const places = await readVariantsOnHandByLocation(
      tx,
      storeId,
      order.lines.map((line) => line.variantId),
    );
    return places.map((place) => ({
      locationId: place.locationId,
      name: place.name,
      lines: order.lines.map((line) => ({
        orderLineId: line.id,
        onHand: place.onHand.get(line.variantId) ?? null,
      })),
    }));
  });
}
