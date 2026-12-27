/**
 * GraphQL operations of the payouts page (Figma 70, P5-07), typed from the API's schema
 * (ADR-0015): each connected payment app's balance, payouts and disputes, read live from its
 * provider, and the bank transfers waiting for the merchant's check.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

const STORE_PAYOUTS = parseGraphql(`
  query StorePayouts($storeId: ID!) {
    storePayouts(storeId: $storeId) {
      appId appName mode dashboardUrl unavailable
      available { amount currency }
      pending { amount currency }
      payouts { id amount currency status arrivalDate destination failureCode }
      disputes { id amount currency reason status respondBy openedAt orderId dashboardUrl }
    }
  }
`);

const UNPAID_ORDER_TOTALS = parseGraphql(`
  query UnpaidOrderTotals($storeId: ID!) {
    unpaidOrderTotals(storeId: $storeId, paymentMethod: bank_transfer) { currency count amount }
  }
`);

/** A connected payment app as the payouts page reads it. */
export type PaymentAppPayoutsRecord = ResultOf<typeof STORE_PAYOUTS>['storePayouts'][number];

/** A payout to the merchant's bank. */
export type ProviderPayoutRecord = NonNullable<PaymentAppPayoutsRecord['payouts']>[number];

/** A dispute at a provider. */
export type ProviderDisputeRecord = NonNullable<PaymentAppPayoutsRecord['disputes']>[number];

/** Bank transfers waiting, in one currency. */
export type UnpaidOrderTotalRecord = ResultOf<
  typeof UNPAID_ORDER_TOTALS
>['unpaidOrderTotals'][number];

/**
 * The query key of the store's payouts reads.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildStorePayoutsQueryKey(storeId: string): unknown[] {
  return ['storePayouts', storeId];
}

/**
 * Reads each connected payment app's balance, payouts and disputes (70).
 *
 * @param storeId - The store.
 * @returns The apps, in the order they were connected.
 * @throws GraphqlRequestError `FORBIDDEN` without payouts: view.
 */
export async function requestStorePayouts(storeId: string): Promise<PaymentAppPayoutsRecord[]> {
  return (await requestGraphql(STORE_PAYOUTS, { storeId })).storePayouts;
}

/**
 * The query key of the bank transfers waiting.
 *
 * @param storeId - The store.
 * @returns The key.
 */
export function buildUnpaidTransfersQueryKey(storeId: string): unknown[] {
  return ['unpaidOrderTotals', storeId, 'bank_transfer'];
}

/**
 * Reads the bank transfers waiting for the merchant's check, per currency (70).
 *
 * @param storeId - The store.
 * @returns One total per currency.
 * @throws GraphqlRequestError `FORBIDDEN` without orders: view.
 */
export async function requestUnpaidTransfers(storeId: string): Promise<UnpaidOrderTotalRecord[]> {
  return (await requestGraphql(UNPAID_ORDER_TOTALS, { storeId })).unpaidOrderTotals;
}
