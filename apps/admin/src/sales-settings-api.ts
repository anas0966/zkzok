/**
 * GraphQL operations of the sales settings screens (Figma 40 and 41, P4-03b), typed from the
 * API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const PAYMENT_FIELDS = parseGraphql(`
  fragment PaymentSettingsFields on PaymentSettings {
    codEnabled
    bankTransfer { enabled bankName accountHolder ibanMasked cliqAlias cancelAfterDays }
  }
`);

/** The payment settings as screen 40 shows them. */
export type PaymentSettingsRecord = ResultOf<typeof PAYMENT_FIELDS>;

const PAYMENT_SETTINGS = parseGraphql(
  `query StorePaymentSettings($storeId: ID!) {
    storePaymentSettings(storeId: $storeId) { ...PaymentSettingsFields }
  }`,
  [PAYMENT_FIELDS],
);

const SAVE_PAYMENT_SETTINGS = parseGraphql(
  `mutation SaveStorePaymentSettings($storeId: ID!, $input: PaymentSettingsInput!) {
    saveStorePaymentSettings(storeId: $storeId, input: $input) { ...PaymentSettingsFields }
  }`,
  [PAYMENT_FIELDS],
);

/** What a payment settings save sends. */
export type PaymentSettingsInput = VariablesOf<typeof SAVE_PAYMENT_SETTINGS>['input'];

const CHECKOUT_FIELDS = parseGraphql(`
  fragment CheckoutSettingsFields on CheckoutSettings {
    customerAccounts contactMethod companyField postalCodeField orderNotes
    codConfirmation codConfirmationHours
  }
`);

/** The checkout settings as screen 41 shows them. */
export type CheckoutSettingsRecord = ResultOf<typeof CHECKOUT_FIELDS>;

const CHECKOUT_SETTINGS = parseGraphql(
  `query StoreCheckoutSettings($storeId: ID!) {
    storeCheckoutSettings(storeId: $storeId) { ...CheckoutSettingsFields }
  }`,
  [CHECKOUT_FIELDS],
);

const SAVE_CHECKOUT_SETTINGS = parseGraphql(
  `mutation SaveStoreCheckoutSettings($storeId: ID!, $input: CheckoutSettingsInput!) {
    saveStoreCheckoutSettings(storeId: $storeId, input: $input) { ...CheckoutSettingsFields }
  }`,
  [CHECKOUT_FIELDS],
);

/**
 * The query key of a store's sales settings.
 *
 * @param storeId - The store.
 * @param part - `payments` or `checkout`.
 * @returns The key.
 */
export function buildSalesSettingsQueryKey(
  storeId: string,
  part: 'payments' | 'checkout',
): unknown[] {
  return ['salesSettings', storeId, part];
}

/**
 * Reads the store's payment settings (40).
 *
 * @param storeId - The store.
 * @returns The settings, the IBAN masked.
 */
export async function requestPaymentSettings(storeId: string): Promise<PaymentSettingsRecord> {
  return (await requestGraphql(PAYMENT_SETTINGS, { storeId })).storePaymentSettings;
}

/**
 * Saves the store's payment settings; what the input leaves out stays.
 *
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The settings after the save.
 * @throws GraphqlRequestError `VALIDATION` naming the field (`bankTransfer.iban`…).
 */
export async function submitPaymentSettings(
  storeId: string,
  input: PaymentSettingsInput,
): Promise<PaymentSettingsRecord> {
  return (await requestGraphql(SAVE_PAYMENT_SETTINGS, { storeId, input })).saveStorePaymentSettings;
}

/**
 * Reads the store's checkout settings (41).
 *
 * @param storeId - The store.
 * @returns The settings.
 */
export async function requestCheckoutSettings(storeId: string): Promise<CheckoutSettingsRecord> {
  return (await requestGraphql(CHECKOUT_SETTINGS, { storeId })).storeCheckoutSettings;
}

/**
 * Saves the store's checkout settings.
 *
 * @param storeId - The store.
 * @param input - The settings.
 * @returns The settings after the save.
 */
export async function submitCheckoutSettings(
  storeId: string,
  input: CheckoutSettingsRecord,
): Promise<CheckoutSettingsRecord> {
  return (await requestGraphql(SAVE_CHECKOUT_SETTINGS, { storeId, input }))
    .saveStoreCheckoutSettings;
}
