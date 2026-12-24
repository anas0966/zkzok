/**
 * GraphQL operations of the abandoned checkouts screen (Figma 63, P4-10b), typed from the
 * API's schema (ADR-0015): the started checkouts and their figures, a reminder sent by hand,
 * and the store's recovery settings.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf } from './graphql/tada.ts';

const CART_CHECKOUT_FIELDS = parseGraphql(`
  fragment StoreCartCheckoutFields on StoreCartCheckout {
    id number createdAt firstName lastName email phone channel
    subtotal currency itemCount recovery reminderSentAt orderId orderNumber canSend
  }
`);

/** A started checkout as screen 63 shows it. */
export type StoreCartCheckoutRecord = ResultOf<typeof CART_CHECKOUT_FIELDS>;

const CART_CHECKOUTS = parseGraphql(
  `query StoreCartCheckouts($storeId: ID!, $page: Int) {
    storeCartCheckouts(storeId: $storeId, page: $page) {
      items { ...StoreCartCheckoutFields }
      page pageCount
    }
  }`,
  [CART_CHECKOUT_FIELDS],
);

/** A page of started checkouts. */
export type StoreCartCheckoutPageRecord = ResultOf<typeof CART_CHECKOUTS>['storeCartCheckouts'];

const CART_RECOVERY_SUMMARY = parseGraphql(`
  query StoreCartRecoverySummary($storeId: ID!) {
    storeCartRecoverySummary(storeId: $storeId) {
      current { abandoned recovered recoveredSales }
      previous { abandoned recovered recoveredSales }
      currency bestChannel bestChannelRecovered
    }
  }
`);

/** The 30 days' figures and the 30 before. */
export type CartRecoverySummaryRecord = ResultOf<
  typeof CART_RECOVERY_SUMMARY
>['storeCartRecoverySummary'];

const SEND_CART_REMINDER = parseGraphql(
  `mutation SendCartReminder($storeId: ID!, $checkoutId: ID!) {
    sendCartReminder(storeId: $storeId, checkoutId: $checkoutId) { ...StoreCartCheckoutFields }
  }`,
  [CART_CHECKOUT_FIELDS],
);

const CART_RECOVERY = parseGraphql(`
  query StoreCartRecovery($storeId: ID!) {
    storeCartRecovery(storeId: $storeId) { enabled delayHours }
  }
`);

/** The store's recovery settings. */
export type StoreCartRecoveryRecord = ResultOf<typeof CART_RECOVERY>['storeCartRecovery'];

const SAVE_CART_RECOVERY = parseGraphql(`
  mutation SaveStoreCartRecovery($storeId: ID!, $enabled: Boolean!, $delayHours: Int!) {
    saveStoreCartRecovery(storeId: $storeId, enabled: $enabled, delayHours: $delayHours) {
      enabled delayHours
    }
  }
`);

/** The delays the store may choose, in hours. */
export const CART_REMINDER_DELAY_CHOICES = [1, 6, 24] as const;

/**
 * The query key of a store's started checkouts.
 *
 * @param storeId - The store.
 * @param part - The list, the figures, or the settings.
 * @param page - The list's page.
 * @returns The key.
 */
export function buildAbandonedQueryKey(
  storeId: string,
  part: 'list' | 'summary' | 'settings',
  page?: number,
): unknown[] {
  return ['abandoned', storeId, part, ...(page === undefined ? [] : [page])];
}

/**
 * Formats a checkout's number as the screen shows it.
 *
 * @param number - Its number.
 * @returns E.g. `#C-1001`.
 */
export function formatCheckoutNumber(number: number): string {
  return `#C-${String(number)}`;
}

/**
 * Reads the screen's address query: its page.
 *
 * @param search - The address's query values.
 * @returns The page, when past the first.
 */
export function readAbandonedSearch(search: unknown): { readonly page?: number } {
  const page = Number((search as { page?: unknown } | null)?.page);
  return Number.isInteger(page) && page > 1 ? { page } : {};
}

/**
 * Reads a page of the store's started checkouts.
 *
 * @param storeId - The store.
 * @param page - The page.
 * @returns The page.
 */
export async function requestStoreCartCheckouts(
  storeId: string,
  page: number,
): Promise<StoreCartCheckoutPageRecord> {
  return (await requestGraphql(CART_CHECKOUTS, { storeId, page })).storeCartCheckouts;
}

/**
 * Reads the store's 30 days of cart recovery and the 30 before.
 *
 * @param storeId - The store.
 * @returns The figures.
 */
export async function requestCartRecoverySummary(
  storeId: string,
): Promise<CartRecoverySummaryRecord> {
  return (await requestGraphql(CART_RECOVERY_SUMMARY, { storeId })).storeCartRecoverySummary;
}

/**
 * Sends a started checkout's reminder now.
 *
 * @param storeId - The store.
 * @param checkoutId - The checkout.
 * @returns The checkout, reminded.
 */
export async function submitCartReminder(
  storeId: string,
  checkoutId: string,
): Promise<StoreCartCheckoutRecord> {
  return (await requestGraphql(SEND_CART_REMINDER, { storeId, checkoutId })).sendCartReminder;
}

/**
 * Reads the store's recovery settings.
 *
 * @param storeId - The store.
 * @returns On or off, and the delay.
 */
export async function requestStoreCartRecovery(storeId: string): Promise<StoreCartRecoveryRecord> {
  return (await requestGraphql(CART_RECOVERY, { storeId })).storeCartRecovery;
}

/**
 * Saves the store's recovery settings.
 *
 * @param storeId - The store.
 * @param settings - On or off, and the delay (1, 6 or 24 hours).
 * @returns The settings saved.
 */
export async function submitStoreCartRecovery(
  storeId: string,
  settings: StoreCartRecoveryRecord,
): Promise<StoreCartRecoveryRecord> {
  return (await requestGraphql(SAVE_CART_RECOVERY, { storeId, ...settings })).saveStoreCartRecovery;
}
