/**
 * An order's timeline (P4-06): one helper writes every event, in the transaction of what it
 * records, so the timeline never says something happened that did not.
 * @module orders
 */
import type { TenantTransaction } from '@zkzok/db';
import type { OrderEventKind } from './rules.ts';
import { orderEvents, type OrderEventActor } from './schema.ts';

/** Who did something to an order: the shopper, a member (by name), or the platform. */
export type OrderActor =
  | { readonly type: 'shopper' | 'system' }
  | { readonly type: 'member'; readonly userId: string; readonly name: string };

/**
 * Writes an event to an order's timeline.
 *
 * @param tx - The transaction of what it records, in the store's context.
 * @param event - The order, the store, what happened, who did it and the note or reason.
 * @param event.orderId - The order.
 * @param event.storeId - Its store.
 * @param event.kind - What happened.
 * @param event.actor - Who did it.
 * @param event.note - A note's text, or why the order was cancelled.
 * @returns Resolves once written.
 */
export async function recordOrderEvent(
  tx: TenantTransaction,
  event: {
    readonly orderId: string;
    readonly storeId: string;
    readonly kind: OrderEventKind;
    readonly actor: OrderActor;
    readonly note?: string | null;
  },
): Promise<void> {
  const { actor } = event;
  const actorType: OrderEventActor = actor.type;
  await tx.insert(orderEvents).values({
    orderId: event.orderId,
    storeId: event.storeId,
    kind: event.kind,
    actorType,
    actorUserId: actor.type === 'member' ? actor.userId : null,
    actorName: actor.type === 'member' ? actor.name : null,
    note: event.note ?? null,
  });
}
