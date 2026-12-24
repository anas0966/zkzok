/**
 * GraphQL operations of the orders screens (Figma 14, 17, 215, 216; P4-06b), typed from the
 * API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const STORE_ORDERS = parseGraphql(`
  query StoreOrders($storeId: ID!, $input: OrderListInput) {
    storeOrders(storeId: $storeId, input: $input) {
      items {
        id number createdAt customerName phone currency total paymentMethod paymentStatus status
        fulfillmentStatus
      }
      total page pageSize pageCount
      counts { all toConfirm unpaid unfulfilled cancelled }
    }
  }
`);

/** A page of the list (screen 14). */
export type OrderListRecord = ResultOf<typeof STORE_ORDERS>['storeOrders'];

/** An order in the list. */
export type OrderListRow = OrderListRecord['items'][number];

/** What the list asks for: tab, search, filters and page. */
export type OrderListInput = NonNullable<VariablesOf<typeof STORE_ORDERS>['input']>;

const STORE_ORDER_FIELDS = parseGraphql(`
  fragment StoreOrderFields on StoreOrder {
    id number status paymentMethod paymentStatus fulfillmentStatus refunded customerId currency
    email phone
    note marketingConsent locale createdAt confirmedAt cancelledAt
    totals { subtotal shipping codFee tax taxIncluded total }
    shippingAddress {
      firstName lastName company address1 address2 city region postalCode country phone
    }
    shippingRate { name minDays maxDays }
    lines {
      id variantId productTitle variantTitle quantity unitPrice lineTotal
      fulfilledQuantity returnedQuantity refundedQuantity countsStock
    }
    fulfillments {
      id locationId carrier trackingNumber status createdAt deliveredAt
      lines { orderLineId quantity }
    }
    returns {
      id number status reason restockLocationId createdAt receivedAt closedAt
      lines { orderLineId quantity }
    }
    refunds {
      id returnId status method amount shippingAmount reason createdAt decidedAt
      lines { orderLineId quantity }
    }
    events { id kind actorType actorName note createdAt }
  }
`);

/** An order as screen 17 shows it. */
export type StoreOrderRecord = ResultOf<typeof STORE_ORDER_FIELDS>;

/** The order fragment, for the fulfilment and returns operations (P4-07c). */
export { STORE_ORDER_FIELDS };

const STORE_ORDER = parseGraphql(
  `query StoreOrder($storeId: ID!, $orderId: ID!) {
    storeOrder(storeId: $storeId, orderId: $orderId) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

const MARK_ORDER_PAID = parseGraphql(
  `mutation MarkOrderPaid($storeId: ID!, $orderId: ID!) {
    markOrderPaid(storeId: $storeId, orderId: $orderId) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

const CONFIRM_ORDER_MANUALLY = parseGraphql(
  `mutation ConfirmOrderManually($storeId: ID!, $orderId: ID!) {
    confirmOrderManually(storeId: $storeId, orderId: $orderId) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

const CANCEL_ORDER = parseGraphql(
  `mutation CancelOrder($storeId: ID!, $orderId: ID!, $reason: String!) {
    cancelOrder(storeId: $storeId, orderId: $orderId, reason: $reason) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

const ADD_ORDER_NOTE = parseGraphql(
  `mutation AddOrderNote($storeId: ID!, $orderId: ID!, $note: String!) {
    addOrderNote(storeId: $storeId, orderId: $orderId, note: $note) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

/**
 * The query key of a store's order list (every page and filter under it).
 *
 * @param storeId - The store.
 * @param input - The tab, search, filters and page, if one page.
 * @returns The key.
 */
export function buildOrderListQueryKey(storeId: string, input?: OrderListInput): unknown[] {
  return input ? ['storeOrders', storeId, input] : ['storeOrders', storeId];
}

/**
 * The query key of one order.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The key.
 */
export function buildStoreOrderQueryKey(storeId: string, orderId: string): unknown[] {
  return ['storeOrder', storeId, orderId];
}

/**
 * Reads a page of the store's orders (14).
 *
 * @param storeId - The store.
 * @param input - The tab, search, filters and page.
 * @returns The page with each tab's count.
 */
export async function requestStoreOrders(
  storeId: string,
  input: OrderListInput,
): Promise<OrderListRecord> {
  return (await requestGraphql(STORE_ORDERS, { storeId, input })).storeOrders;
}

/**
 * Reads an order with its lines and timeline (17).
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws GraphqlRequestError `NOT_FOUND` for an order of no store of theirs.
 */
export async function requestStoreOrder(
  storeId: string,
  orderId: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(STORE_ORDER, { storeId, orderId })).storeOrder;
}

/**
 * Marks a bank-transfer order paid.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE` when it no longer waits for its payment.
 */
export async function submitOrderPayment(
  storeId: string,
  orderId: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(MARK_ORDER_PAID, { storeId, orderId })).markOrderPaid;
}

/**
 * Confirms a cash-on-delivery order by hand.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE` when it no longer waits for its code.
 */
export async function submitOrderConfirmation(
  storeId: string,
  orderId: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(CONFIRM_ORDER_MANUALLY, { storeId, orderId })).confirmOrderManually;
}

/**
 * Cancels an order with a reason.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param reason - Why (may be empty).
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE` when it may no longer be cancelled.
 */
export async function submitOrderCancellation(
  storeId: string,
  orderId: string,
  reason: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(CANCEL_ORDER, { storeId, orderId, reason })).cancelOrder;
}

/**
 * Writes a team note on an order.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param note - The note.
 * @returns The order.
 * @throws GraphqlRequestError `VALIDATION` (`note`) for an empty or too long note.
 */
export async function submitOrderNote(
  storeId: string,
  orderId: string,
  note: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(ADD_ORDER_NOTE, { storeId, orderId, note })).addOrderNote;
}

/** The list's tabs (screen 14). */
export const ORDER_TABS = ['all', 'toConfirm', 'unpaid', 'unfulfilled', 'cancelled'] as const;
export type OrderTab = (typeof ORDER_TABS)[number];

/** The ways to pay the list filters by. */
export const ORDER_PAYMENT_METHODS = ['cod', 'bank_transfer'] as const;

/** The list's parameters in the address (`?tab=unpaid&q=1042&payment=cod&page=2`). */
export interface OrderListSearch {
  readonly tab?: Exclude<OrderTab, 'all'>;
  readonly q?: string;
  readonly payment?: (typeof ORDER_PAYMENT_METHODS)[number];
  readonly page?: number;
}

/**
 * Reads the list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readOrderListSearch(search: Readonly<Record<string, unknown>>): OrderListSearch {
  const { tab, q, payment, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  return {
    ...(typeof tab === 'string' && tab !== 'all' && (ORDER_TABS as readonly string[]).includes(tab)
      ? { tab: tab as Exclude<OrderTab, 'all'> }
      : {}),
    ...(typeof q === 'string' && q.trim() !== '' ? { q: q.trim().slice(0, 100) } : {}),
    ...(typeof payment === 'string' &&
    (ORDER_PAYMENT_METHODS as readonly string[]).includes(payment)
      ? { payment: payment as (typeof ORDER_PAYMENT_METHODS)[number] }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}
