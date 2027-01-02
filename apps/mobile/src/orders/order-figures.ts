/**
 * The phone's orders (screens 215–216, P6-04): the documents it sends, and what the screens
 * work out from the answers: each order's badge, the list's days, what is left to ship and from
 * where, and the words for a refusal. Pure, so the tests read it without a screen.
 * @module mobile
 */
import { GraphqlRequestError, parseGraphql, type ResultOf } from '@zkzok/graphql';

/** A page of the store's orders in a tab, searched. */
export const STORE_ORDER_PAGE = parseGraphql(`
  query MobileStoreOrders($storeId: ID!, $input: OrderListInput!) {
    storeOrders(storeId: $storeId, input: $input) {
      counts { all toConfirm unpaid unfulfilled cancelled }
      items {
        id number customerName total currency paymentMethod paymentStatus status
        fulfillmentStatus createdAt itemCount
      }
      page pageCount
    }
  }
`);

/** One order, as its page shows it. */
export const STORE_ORDER = parseGraphql(`
  query MobileStoreOrder($storeId: ID!, $orderId: ID!) {
    storeOrder(storeId: $storeId, orderId: $orderId) {
      id number createdAt currency status paymentStatus paymentMethod fulfillmentStatus
      phone email note refunded
      lines { id productTitle variantTitle quantity fulfilledQuantity unitPrice lineTotal }
      totals { subtotal shipping codFee tax taxIncluded total }
      shippingRate { name }
      shippingAddress { firstName lastName address1 address2 city region country }
    }
  }
`);

/** The store's locations with each line's units there. */
export const FULFILLMENT_LOCATIONS = parseGraphql(`
  query MobileFulfillmentLocations($storeId: ID!, $orderId: ID!) {
    orderFulfillmentLocations(storeId: $storeId, orderId: $orderId) {
      locationId name lines { orderLineId onHand }
    }
  }
`);

/** Confirms a cash-on-delivery order by hand. */
export const CONFIRM_ORDER = parseGraphql(`
  mutation MobileConfirmOrder($storeId: ID!, $orderId: ID!) {
    confirmOrderManually(storeId: $storeId, orderId: $orderId) { id }
  }
`);

/** Marks a transfer received. */
export const MARK_ORDER_PAID = parseGraphql(`
  mutation MobileMarkOrderPaid($storeId: ID!, $orderId: ID!) {
    markOrderPaid(storeId: $storeId, orderId: $orderId) { id }
  }
`);

/** Cancels an order with a reason. */
export const CANCEL_ORDER = parseGraphql(`
  mutation MobileCancelOrder($storeId: ID!, $orderId: ID!, $reason: String!) {
    cancelOrder(storeId: $storeId, orderId: $orderId, reason: $reason) { id }
  }
`);

/** Ships units from a location. */
export const FULFILL_ORDER = parseGraphql(`
  mutation MobileFulfillOrder($storeId: ID!, $orderId: ID!, $input: OrderFulfillmentInput!) {
    createOrderFulfillment(storeId: $storeId, orderId: $orderId, input: $input) { id }
  }
`);

/** A page of the list. */
export type OrderPage = ResultOf<typeof STORE_ORDER_PAGE>['storeOrders'];
/** One order in the list. */
export type OrderListEntry = OrderPage['items'][number];
/** One order, in full. */
export type PhoneOrder = ResultOf<typeof STORE_ORDER>['storeOrder'];
/** A location the order can ship from. */
export type FulfillmentLocation = ResultOf<
  typeof FULFILLMENT_LOCATIONS
>['orderFulfillmentLocations'][number];

/** The list's tabs, in the design's order. */
export const ORDER_LIST_TABS = ['all', 'unfulfilled', 'unpaid', 'toConfirm', 'cancelled'] as const;
/** One tab. */
export type OrderListTab = (typeof ORDER_LIST_TABS)[number];

/** What an order's badge says, and how it looks. */
export interface OrderBadge {
  readonly kind: 'cancelled' | 'toConfirm' | 'unpaid' | 'unfulfilled' | 'partial' | 'fulfilled';
  readonly tone: 'neutral' | 'highlight' | 'warning' | 'destructive';
}

/**
 * Picks the one thing an order's row says about it: cancelled, waiting for its call, waiting for
 * payment, or how much has shipped.
 *
 * @param order - The order's statuses.
 * @param order.status - Its status.
 * @param order.fulfillmentStatus - How much has shipped.
 * @returns The badge.
 */
export function readOrderBadge(order: {
  readonly status: PhoneOrder['status'];
  readonly fulfillmentStatus: PhoneOrder['fulfillmentStatus'];
}): OrderBadge {
  if (order.status === 'cancelled') return { kind: 'cancelled', tone: 'destructive' };
  if (order.status === 'unconfirmed') return { kind: 'toConfirm', tone: 'highlight' };
  if (order.status === 'awaiting_payment') return { kind: 'unpaid', tone: 'warning' };
  if (order.fulfillmentStatus === 'fulfilled') return { kind: 'fulfilled', tone: 'neutral' };
  return order.fulfillmentStatus === 'partial'
    ? { kind: 'partial', tone: 'warning' }
    : { kind: 'unfulfilled', tone: 'warning' };
}

/** A day of the list: today, yesterday, or its date. */
export type OrderDay =
  | { readonly kind: 'today' | 'yesterday'; readonly key: string }
  | { readonly kind: 'date'; readonly key: string; readonly date: Date };

/**
 * Names the phone's day a moment falls on.
 *
 * @param date - The moment.
 * @returns E.g. `2027-01-02`, in the phone's time zone.
 */
function readLocalDay(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Groups the list's orders by the phone's day, newest first as they came.
 *
 * @param orders - The orders, newest first.
 * @param now - The phone's time.
 * @returns Each day with its orders.
 */
export function groupOrdersByDay<Entry extends { readonly createdAt: string }>(
  orders: readonly Entry[],
  now: Date,
): readonly { readonly day: OrderDay; readonly orders: readonly Entry[] }[] {
  const today = readLocalDay(now);
  const yesterday = readLocalDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groups: { day: OrderDay; orders: Entry[] }[] = [];
  for (const order of orders) {
    const created = new Date(order.createdAt);
    const key = readLocalDay(created);
    const last = groups.at(-1);
    if (last?.day.key === key) {
      last.orders.push(order);
      continue;
    }
    const day: OrderDay =
      key === today
        ? { kind: 'today', key }
        : key === yesterday
          ? { kind: 'yesterday', key }
          : { kind: 'date', key, date: created };
    groups.push({ day, orders: [order] });
  }
  return groups;
}

/** A line with units still to ship. */
export interface LineLeft {
  readonly orderLineId: string;
  readonly quantity: number;
}

/**
 * Lists the units each line still has to ship.
 *
 * @param order - The order's lines.
 * @returns The lines with units left.
 */
export function listUnitsLeft(order: {
  readonly lines: readonly {
    readonly id: string;
    readonly quantity: number;
    readonly fulfilledQuantity: number;
  }[];
}): readonly LineLeft[] {
  return order.lines
    .map((line) => ({ orderLineId: line.id, quantity: line.quantity - line.fulfilledQuantity }))
    .filter((line) => line.quantity > 0);
}

/**
 * Suggests where to ship from: the first location holding every line's units (a line that
 * counts no stock always fits), or the first location when none holds all.
 *
 * @param locations - The store's locations, in priority order.
 * @param left - What is left to ship.
 * @returns The location's id, or `null` without a location.
 */
export function suggestFulfillmentLocation(
  locations: readonly FulfillmentLocation[],
  left: readonly LineLeft[],
): string | null {
  const holding = locations.find((location) =>
    left.every((line) => {
      const stock = location.lines.find((entry) => entry.orderLineId === line.orderLineId);
      return stock?.onHand === null || (stock?.onHand ?? 0) >= line.quantity;
    }),
  );
  return (holding ?? locations[0])?.locationId ?? null;
}

/**
 * Tells whether a contact came masked (the person's role hides customers' contact, P4-11).
 *
 * @param value - The phone or email as received.
 * @returns True when masked.
 */
export function isMaskedContact(value: string | null): boolean {
  return value?.includes('•') ?? false;
}

/** Why an action on an order failed, as the phone words it. */
export type OrderFailure = 'state' | 'stock' | 'forbidden' | 'network' | 'other';

/**
 * Words a refused action: the order changed meanwhile, not enough stock, not allowed, no
 * connection, or something else.
 *
 * @param error - What the request threw.
 * @returns The kind of failure.
 */
export function readOrderFailure(error: unknown): OrderFailure {
  if (!(error instanceof GraphqlRequestError)) return 'other';
  switch (error.code) {
    case 'INVALID_STATE':
      return 'state';
    case 'OUT_OF_STOCK':
      return 'stock';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'NETWORK':
      return 'network';
    default:
      return 'other';
  }
}
