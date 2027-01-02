/**
 * What can be done to an order next (P6-04), with no server dependency, so the admin's order
 * page (17) and the phone's (216) offer the same actions the server accepts.
 * @module orders
 */
import type { FulfillmentStatus, OrderStatus } from './rules.ts';

/** The statuses an order may be cancelled from (fulfilled orders are returned, P4-07). */
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  'unconfirmed',
  'awaiting_payment',
  'confirmed',
];

/** An action on an order's status. */
export type OrderAction = 'confirm' | 'markPaid' | 'fulfill' | 'cancel';

/**
 * Lists the actions an order's status allows, for someone who may edit orders: confirm a
 * cash-on-delivery order waiting for its call, mark a transfer paid, ship what is left of a
 * confirmed order, or cancel one with nothing shipped yet.
 *
 * @param order - The order's status and how much has shipped.
 * @param order.status - Its status.
 * @param order.fulfillmentStatus - How much has shipped.
 * @param canEdit - Whether the person may edit orders (none otherwise).
 * @returns The actions, the main one first.
 * @see confirmOrderManually - confirm.
 * @see markOrderPaid - mark paid.
 * @see createOrderFulfillment - fulfil.
 * @see cancelOrder - cancel.
 */
export function listOrderActions(
  order: { readonly status: OrderStatus; readonly fulfillmentStatus: FulfillmentStatus },
  canEdit: boolean,
): readonly OrderAction[] {
  if (!canEdit) return [];
  const actions: OrderAction[] = [];
  if (order.status === 'unconfirmed') actions.push('confirm');
  if (order.status === 'awaiting_payment') actions.push('markPaid');
  if (order.status === 'confirmed' && order.fulfillmentStatus !== 'fulfilled') {
    actions.push('fulfill');
  }
  // The server cancels only what has not shipped at all (shipped units are returned instead).
  if (CANCELLABLE_STATUSES.includes(order.status) && order.fulfillmentStatus === 'unfulfilled') {
    actions.push('cancel');
  }
  return actions;
}
