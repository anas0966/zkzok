/**
 * GraphQL operations of fulfilment, returns and refunds (Figma 57–60; P4-07c), typed from the
 * API's schema (ADR-0015). Every change answers the whole order, as screen 17 shows it.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { STORE_ORDER_FIELDS, type StoreOrderRecord } from './orders-api.ts';

const FULFILLMENT_LOCATIONS = parseGraphql(`
  query OrderFulfillmentLocations($storeId: ID!, $orderId: ID!) {
    orderFulfillmentLocations(storeId: $storeId, orderId: $orderId) {
      locationId name lines { orderLineId onHand }
    }
  }
`);

/** Where an order can ship from, with its lines' units on hand there (57). */
export type FulfillmentLocationRecord = ResultOf<
  typeof FULFILLMENT_LOCATIONS
>['orderFulfillmentLocations'][number];

const CREATE_FULFILLMENT = parseGraphql(
  `mutation CreateOrderFulfillment($storeId: ID!, $orderId: ID!, $input: OrderFulfillmentInput!) {
    createOrderFulfillment(storeId: $storeId, orderId: $orderId, input: $input) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

/** A shipment as screen 57 sends it. */
export type FulfillmentInput = VariablesOf<typeof CREATE_FULFILLMENT>['input'];

const MARK_DELIVERED = parseGraphql(
  `mutation MarkFulfillmentDelivered($storeId: ID!, $orderId: ID!, $fulfillmentId: ID!) {
    markFulfillmentDelivered(storeId: $storeId, orderId: $orderId, fulfillmentId: $fulfillmentId) {
      ...StoreOrderFields
    }
  }`,
  [STORE_ORDER_FIELDS],
);

const CREATE_RETURN = parseGraphql(
  `mutation CreateOrderReturn($storeId: ID!, $orderId: ID!, $input: OrderReturnInput!) {
    createOrderReturn(storeId: $storeId, orderId: $orderId, input: $input) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

/** A return as the order page sends it. */
export type ReturnInput = VariablesOf<typeof CREATE_RETURN>['input'];

const RECEIVE_RETURN = parseGraphql(
  `mutation MarkOrderReturnReceived($storeId: ID!, $orderId: ID!, $partId: ID!, $locationId: ID) {
    markOrderReturnReceived(storeId: $storeId, orderId: $orderId, partId: $partId, locationId: $locationId) {
      ...StoreOrderFields
    }
  }`,
  [STORE_ORDER_FIELDS],
);

const CREATE_REFUND = parseGraphql(
  `mutation CreateOrderRefund($storeId: ID!, $orderId: ID!, $input: OrderRefundInput!) {
    createOrderRefund(storeId: $storeId, orderId: $orderId, input: $input) { ...StoreOrderFields }
  }`,
  [STORE_ORDER_FIELDS],
);

/** A refund as screen 58 sends it. */
export type RefundInput = VariablesOf<typeof CREATE_REFUND>['input'];

/** The steps that take a return or a refund one status on, by the part's id. */
const PART_STEPS = {
  approveOrderReturn: parseGraphql(
    `mutation ApproveOrderReturn($storeId: ID!, $orderId: ID!, $partId: ID!) {
      approveOrderReturn(storeId: $storeId, orderId: $orderId, partId: $partId) { ...StoreOrderFields }
    }`,
    [STORE_ORDER_FIELDS],
  ),
  rejectOrderReturn: parseGraphql(
    `mutation RejectOrderReturn($storeId: ID!, $orderId: ID!, $partId: ID!) {
      rejectOrderReturn(storeId: $storeId, orderId: $orderId, partId: $partId) { ...StoreOrderFields }
    }`,
    [STORE_ORDER_FIELDS],
  ),
  closeOrderReturn: parseGraphql(
    `mutation CloseOrderReturn($storeId: ID!, $orderId: ID!, $partId: ID!) {
      closeOrderReturn(storeId: $storeId, orderId: $orderId, partId: $partId) { ...StoreOrderFields }
    }`,
    [STORE_ORDER_FIELDS],
  ),
  approveOrderRefund: parseGraphql(
    `mutation ApproveOrderRefund($storeId: ID!, $orderId: ID!, $partId: ID!) {
      approveOrderRefund(storeId: $storeId, orderId: $orderId, partId: $partId) { ...StoreOrderFields }
    }`,
    [STORE_ORDER_FIELDS],
  ),
  rejectOrderRefund: parseGraphql(
    `mutation RejectOrderRefund($storeId: ID!, $orderId: ID!, $partId: ID!) {
      rejectOrderRefund(storeId: $storeId, orderId: $orderId, partId: $partId) { ...StoreOrderFields }
    }`,
    [STORE_ORDER_FIELDS],
  ),
};

/** A step of a return or a refund. */
export type OrderPartStep = keyof typeof PART_STEPS;

const STORE_RETURNS = parseGraphql(`
  query StoreReturns($storeId: ID!, $status: ReturnStatus, $page: Int) {
    storeReturns(storeId: $storeId, status: $status, page: $page) {
      items {
        id number status reason createdAt orderId orderNumber customerName
        items { title quantity }
      }
      counts { requested approved declined received closed }
      page pageSize
    }
  }
`);

/** A page of the returns list (59). */
export type ReturnListRecord = ResultOf<typeof STORE_RETURNS>['storeReturns'];

/** A return's status. */
export type ReturnStatus = ReturnListRecord['items'][number]['status'];

const STORE_RETURN = parseGraphql(
  `query StoreReturn($storeId: ID!, $returnId: ID!) {
    storeReturn(storeId: $storeId, returnId: $returnId) {
      return { id }
      order { ...StoreOrderFields }
    }
  }`,
  [STORE_ORDER_FIELDS],
);

/**
 * The query key of the store's returns (every status and page under it).
 *
 * @param storeId - The store.
 * @param status - The status, if one.
 * @param page - The page, if one.
 * @returns The key.
 */
export function buildStoreReturnsQueryKey(
  storeId: string,
  status?: ReturnStatus,
  page?: number,
): unknown[] {
  return status ? ['storeReturns', storeId, status, page ?? 1] : ['storeReturns', storeId];
}

/**
 * Reads where an order can ship from (57).
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @returns The store's locations with the lines' units there.
 */
export async function requestFulfillmentLocations(
  storeId: string,
  orderId: string,
): Promise<FulfillmentLocationRecord[]> {
  return (await requestGraphql(FULFILLMENT_LOCATIONS, { storeId, orderId }))
    .orderFulfillmentLocations;
}

/**
 * Ships units of an order from a location (57).
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The location, the units per line, the carrier and tracking number.
 * @returns The order.
 * @throws GraphqlRequestError `VALIDATION` (`lines`, `locationId`), `OUT_OF_STOCK`,
 *   `INVALID_STATE`.
 */
export async function submitOrderFulfillment(
  storeId: string,
  orderId: string,
  input: FulfillmentInput,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(CREATE_FULFILLMENT, { storeId, orderId, input }))
    .createOrderFulfillment;
}

/**
 * Marks a shipment delivered.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param fulfillmentId - The shipment.
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE` when it was delivered already.
 */
export async function submitFulfillmentDelivered(
  storeId: string,
  orderId: string,
  fulfillmentId: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(MARK_DELIVERED, { storeId, orderId, fulfillmentId }))
    .markFulfillmentDelivered;
}

/**
 * Records a return of shipped units.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The units per line and the reason.
 * @returns The order.
 * @throws GraphqlRequestError `VALIDATION` (`lines`, `reason`), `INVALID_STATE`.
 */
export async function submitOrderReturn(
  storeId: string,
  orderId: string,
  input: ReturnInput,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(CREATE_RETURN, { storeId, orderId, input })).createOrderReturn;
}

/**
 * Receives an approved return, its units back to a location or not.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param returnId - The return.
 * @param locationId - Where its units go back to, or `null` (damaged).
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE`, `VALIDATION` (`locationId`).
 */
export async function submitReturnReceipt(
  storeId: string,
  orderId: string,
  returnId: string,
  locationId: string | null,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(RECEIVE_RETURN, { storeId, orderId, partId: returnId, locationId }))
    .markOrderReturnReceived;
}

/**
 * Takes a return or a refund one status on: approve, reject or close.
 *
 * @param step - The step.
 * @param storeId - The store.
 * @param orderId - The order.
 * @param partId - The return or the refund.
 * @returns The order.
 * @throws GraphqlRequestError `INVALID_STATE` (not at the step's start), `FORBIDDEN` (a refund
 *   answered by a member with a refund limit).
 */
export async function submitOrderPartStep(
  step: OrderPartStep,
  storeId: string,
  orderId: string,
  partId: string,
): Promise<StoreOrderRecord> {
  // The five documents take the same variables and answer the order under the step's name.
  const document = PART_STEPS[step] as typeof PART_STEPS.approveOrderReturn;
  const answer = await requestGraphql(document, { storeId, orderId, partId });
  return (answer as unknown as Record<OrderPartStep, StoreOrderRecord>)[step];
}

/**
 * Records a refund (58); awaiting approval for a member with a refund limit.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param input - The lines, the shipping, the amount, the method, the reason and the return.
 * @returns The order.
 * @throws GraphqlRequestError `VALIDATION` (`lines`, `amount`, `includeShipping`, `reason`),
 *   `INVALID_STATE` (not paid).
 */
export async function submitOrderRefund(
  storeId: string,
  orderId: string,
  input: RefundInput,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(CREATE_REFUND, { storeId, orderId, input })).createOrderRefund;
}

/**
 * Reads a page of the store's returns in one status (59).
 *
 * @param storeId - The store.
 * @param status - The status.
 * @param page - The page.
 * @returns The page with each status's count.
 */
export async function requestStoreReturns(
  storeId: string,
  status: ReturnStatus,
  page: number,
): Promise<ReturnListRecord> {
  return (await requestGraphql(STORE_RETURNS, { storeId, status, page })).storeReturns;
}

/**
 * Reads a return's order (60).
 *
 * @param storeId - The store.
 * @param returnId - The return.
 * @returns The order, the return among its returns.
 * @throws GraphqlRequestError `NOT_FOUND`.
 */
export async function requestStoreReturn(
  storeId: string,
  returnId: string,
): Promise<StoreOrderRecord> {
  return (await requestGraphql(STORE_RETURN, { storeId, returnId })).storeReturn.order;
}

/** The returns list's statuses, in its tabs' order (59). */
export const RETURN_TABS = ['requested', 'approved', 'received', 'closed', 'declined'] as const;

/** The returns list's parameters in the address (`?status=approved&page=2`). */
export interface ReturnListSearch {
  readonly status?: Exclude<ReturnStatus, 'requested'>;
  readonly page?: number;
}

/**
 * Reads the returns list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readReturnListSearch(search: Readonly<Record<string, unknown>>): ReturnListSearch {
  const { status, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  return {
    ...(typeof status === 'string' &&
    status !== 'requested' &&
    (RETURN_TABS as readonly string[]).includes(status)
      ? { status: status as Exclude<ReturnStatus, 'requested'> }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}

/**
 * Formats a return's number as the store shows it.
 *
 * @param number - The number.
 * @returns `R-1001`.
 */
export function formatReturnNumber(number: number): string {
  return `R-${String(number)}`;
}
