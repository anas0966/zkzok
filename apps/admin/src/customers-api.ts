/**
 * GraphQL operations of the customers screens (Figma 20, 21, 144, 220; P4-08b), typed from the
 * API's schema (ADR-0015).
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';

const STORE_CUSTOMERS = parseGraphql(`
  query StoreCustomers($storeId: ID!, $search: String, $sort: CustomerSort, $page: Int) {
    storeCustomers(storeId: $storeId, search: $search, sort: $sort, page: $page) {
      items {
        id firstName lastName phone email city country ordersCount totalSpent lastOrderAt
        marketingConsent createdAt
      }
      total storeTotal page pageSize pageCount
    }
  }
`);

/** A page of the list (screen 20). */
export type CustomerListRecord = ResultOf<typeof STORE_CUSTOMERS>['storeCustomers'];

/** A customer in the list. */
export type CustomerListRow = CustomerListRecord['items'][number];

const CUSTOMER_FIELDS = parseGraphql(`
  fragment CustomerFields on StoreCustomer {
    id firstName lastName phone email locale ordersCount totalSpent lastOrderAt
    marketingConsent createdAt contactHidden
    addresses {
      id label isDefault
      address {
        firstName lastName company address1 address2 city region postalCode country phone
      }
    }
    notes { id body authorName createdAt }
  }
`);

/** A customer as screen 21 shows them. */
export type CustomerRecord = ResultOf<typeof CUSTOMER_FIELDS>;

/** One of a customer's addresses. */
export type CustomerAddressRecord = CustomerRecord['addresses'][number];

const STORE_CUSTOMER = parseGraphql(
  `query StoreCustomer($storeId: ID!, $customerId: ID!) {
    storeCustomer(storeId: $storeId, customerId: $customerId) { ...CustomerFields }
  }`,
  [CUSTOMER_FIELDS],
);

const CREATE_CUSTOMER = parseGraphql(
  `mutation CreateCustomer($storeId: ID!, $input: CustomerInput!) {
    createCustomer(storeId: $storeId, input: $input) { ...CustomerFields }
  }`,
  [CUSTOMER_FIELDS],
);

/** A customer's details as the dialog sends them. */
export type CustomerInput = VariablesOf<typeof CREATE_CUSTOMER>['input'];

const UPDATE_CUSTOMER = parseGraphql(
  `mutation UpdateCustomer($storeId: ID!, $customerId: ID!, $input: CustomerInput!) {
    updateCustomer(storeId: $storeId, customerId: $customerId, input: $input) { ...CustomerFields }
  }`,
  [CUSTOMER_FIELDS],
);

const SAVE_ADDRESS = parseGraphql(
  `mutation SaveCustomerAddress(
    $storeId: ID!, $customerId: ID!, $addressId: ID, $input: CustomerAddressWriteInput!
  ) {
    saveCustomerAddress(
      storeId: $storeId, customerId: $customerId, addressId: $addressId, input: $input
    ) { ...CustomerFields }
  }`,
  [CUSTOMER_FIELDS],
);

/** An address as the dialog sends it. */
export type CustomerAddressWrite = VariablesOf<typeof SAVE_ADDRESS>['input'];

const DELETE_ADDRESS = parseGraphql(
  `mutation DeleteCustomerAddress($storeId: ID!, $customerId: ID!, $addressId: ID!) {
    deleteCustomerAddress(storeId: $storeId, customerId: $customerId, addressId: $addressId) {
      ...CustomerFields
    }
  }`,
  [CUSTOMER_FIELDS],
);

const ADD_NOTE = parseGraphql(
  `mutation AddCustomerNote($storeId: ID!, $customerId: ID!, $body: String!) {
    addCustomerNote(storeId: $storeId, customerId: $customerId, body: $body) { ...CustomerFields }
  }`,
  [CUSTOMER_FIELDS],
);

/** How the list sorts (screen 20). */
export const CUSTOMER_SORTS = ['newest', 'spent', 'orders', 'lastOrder'] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

/** The list's parameters in the address (`?q=rana&sort=spent&page=2`). */
export interface CustomerListSearch {
  readonly q?: string;
  readonly sort?: Exclude<CustomerSort, 'newest'>;
  readonly page?: number;
}

/**
 * Reads the list's parameters from the address, dropping anything that is not one.
 *
 * @param search - The address's parameters.
 * @returns The parameters.
 */
export function readCustomerListSearch(
  search: Readonly<Record<string, unknown>>,
): CustomerListSearch {
  const { q, sort, page } = search;
  const number = typeof page === 'number' ? page : Number(page);
  return {
    ...(typeof q === 'string' && q.trim() !== '' ? { q: q.trim().slice(0, 100) } : {}),
    ...(typeof sort === 'string' &&
    sort !== 'newest' &&
    (CUSTOMER_SORTS as readonly string[]).includes(sort)
      ? { sort: sort as Exclude<CustomerSort, 'newest'> }
      : {}),
    ...(Number.isInteger(number) && number > 1 && number <= 10_000 ? { page: number } : {}),
  };
}

/**
 * The query key of a store's customer list (every page and search under it).
 *
 * @param storeId - The store.
 * @param search - The search, sort and page, if one page.
 * @returns The key.
 */
export function buildCustomerListQueryKey(storeId: string, search?: CustomerListSearch): unknown[] {
  return search ? ['storeCustomers', storeId, search] : ['storeCustomers', storeId];
}

/**
 * The query key of one customer.
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @returns The key.
 */
export function buildCustomerQueryKey(storeId: string, customerId: string): unknown[] {
  return ['storeCustomer', storeId, customerId];
}

/**
 * Reads a page of the store's customers (20).
 *
 * @param storeId - The store.
 * @param search - The search, sort and page.
 * @returns The page.
 */
export async function requestStoreCustomers(
  storeId: string,
  search: CustomerListSearch,
): Promise<CustomerListRecord> {
  return (
    await requestGraphql(STORE_CUSTOMERS, {
      storeId,
      search: search.q ?? null,
      sort: search.sort ?? null,
      page: search.page ?? null,
    })
  ).storeCustomers;
}

/**
 * Reads a customer with their addresses and notes (21).
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @returns The customer.
 * @throws GraphqlRequestError `NOT_FOUND`.
 */
export async function requestStoreCustomer(
  storeId: string,
  customerId: string,
): Promise<CustomerRecord> {
  return (await requestGraphql(STORE_CUSTOMER, { storeId, customerId })).storeCustomer;
}

/**
 * Adds a customer by hand.
 *
 * @param storeId - The store.
 * @param input - Their details.
 * @returns The customer.
 * @throws GraphqlRequestError `VALIDATION` naming the field (`phone` for one taken).
 */
export async function submitNewCustomer(
  storeId: string,
  input: CustomerInput,
): Promise<CustomerRecord> {
  return (await requestGraphql(CREATE_CUSTOMER, { storeId, input })).createCustomer;
}

/**
 * Changes a customer's details.
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param input - Their details.
 * @returns The customer.
 * @throws GraphqlRequestError `VALIDATION` naming the field.
 */
export async function submitCustomerDetails(
  storeId: string,
  customerId: string,
  input: CustomerInput,
): Promise<CustomerRecord> {
  return (await requestGraphql(UPDATE_CUSTOMER, { storeId, customerId, input })).updateCustomer;
}

/**
 * Adds or changes one of a customer's addresses.
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param addressId - The address to change, or `null` to add one.
 * @param input - The label, the address, and whether it is the default.
 * @returns The customer.
 * @throws GraphqlRequestError `VALIDATION` naming the field.
 */
export async function submitCustomerAddress(
  storeId: string,
  customerId: string,
  addressId: string | null,
  input: CustomerAddressWrite,
): Promise<CustomerRecord> {
  return (await requestGraphql(SAVE_ADDRESS, { storeId, customerId, addressId, input }))
    .saveCustomerAddress;
}

/**
 * Deletes one of a customer's addresses.
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param addressId - The address.
 * @returns The customer.
 */
export async function submitCustomerAddressDeletion(
  storeId: string,
  customerId: string,
  addressId: string,
): Promise<CustomerRecord> {
  return (await requestGraphql(DELETE_ADDRESS, { storeId, customerId, addressId }))
    .deleteCustomerAddress;
}

/**
 * Writes a team note on a customer.
 *
 * @param storeId - The store.
 * @param customerId - The customer.
 * @param body - The note.
 * @returns The customer.
 */
export async function submitCustomerNote(
  storeId: string,
  customerId: string,
  body: string,
): Promise<CustomerRecord> {
  return (await requestGraphql(ADD_NOTE, { storeId, customerId, body })).addCustomerNote;
}
