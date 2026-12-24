/**
 * The Worker's client of the shopper's account routes (P4-08c; `/checkout/v1/.../account`):
 * a sign-in code and the session it opens, the shopper's own details, addresses and orders,
 * and a return they ask for. The session's token goes in `X-Customer-Token` (the Worker keeps
 * it in an HttpOnly cookie), never in the address. A refusal comes back as its code and field;
 * an unreachable or failing API throws, as for the cart.
 * @module storefront
 */
import type {
  CustomerAddressWrite,
  CustomerSessionStarted,
  OwnCustomer,
  SignInCodeSent,
} from '@zkzok/core/customers';
import type { CustomerOrder, CustomerOrderPage, CustomerReturnInput } from '@zkzok/core/orders';
import { readCheckoutAnswer } from './cart-api.ts';
import { sendInternalRequest, type PlatformApiEnv } from './platform-api.ts';

/** Why the account refused a request (the API's `CustomerError` and `OrderError` codes). */
export const ACCOUNT_REFUSALS = [
  'signed_out',
  'not_found',
  'validation',
  'invalid_state',
  'code_invalid',
  'code_expired',
  'code_locked',
  'too_soon',
  'limit_reached',
  'send_failed',
  'rate_limited',
] as const;
export type AccountRefusal = (typeof ACCOUNT_REFUSALS)[number];

/** An answer: what it gave, or why it was refused and on which field. */
export type AccountAnswer<T> =
  { readonly ok: T } | { readonly refused: AccountRefusal; readonly field?: string };

/** A value as JSON carries it: its times as ISO texts. */
export type JsonOf<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? readonly JsonOf<U>[]
    : T extends object
      ? { readonly [K in keyof T]: JsonOf<T[K]> }
      : T;

/** The shopper as the account reads them. */
export type OwnCustomerJson = JsonOf<OwnCustomer>;

/** One of the shopper's orders. */
export type CustomerOrderJson = JsonOf<CustomerOrder>;

/** The Worker's account client. */
export interface AccountApiClient {
  /**
   * Sends a sign-in code to an email or phone.
   *
   * @param storeId - The store.
   * @param address - The shopper's address, for the limits.
   * @param input - The contact and the message's language.
   * @returns Where it went, or the refusal.
   */
  sendSignInCode(
    storeId: string,
    address: string | null,
    input: { readonly contact: string; readonly locale: 'ar' | 'en' },
  ): Promise<AccountAnswer<JsonOf<SignInCodeSent>>>;
  /**
   * Signs in with the code.
   *
   * @param storeId - The store.
   * @param address - The shopper's address, for the limits.
   * @param input - The contact, the code, and whether to stay signed in.
   * @returns The session, or the refusal.
   */
  signIn(
    storeId: string,
    address: string | null,
    input: { readonly contact: string; readonly code: string; readonly remember: boolean },
  ): Promise<AccountAnswer<JsonOf<CustomerSessionStarted>>>;
  /**
   * Ends a session.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @returns Resolves once ended.
   */
  signOut(storeId: string, token: string): Promise<void>;
  /**
   * Reads the session's customer.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @returns The customer, or `null` for no live session.
   */
  readCustomer(storeId: string, token: string): Promise<OwnCustomerJson | null>;
  /**
   * Saves the shopper's name, language and consent.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param input - The details.
   * @returns The customer, or the refusal.
   */
  saveDetails(
    storeId: string,
    token: string,
    input: {
      readonly firstName: string;
      readonly lastName: string;
      readonly locale: 'ar' | 'en' | null;
      readonly marketingConsent: boolean;
    },
  ): Promise<AccountAnswer<OwnCustomerJson>>;
  /**
   * Saves an address, new (`addressId` null) or changed.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param addressId - The address, or `null`.
   * @param input - The label, the address, and whether it is the default.
   * @returns The customer, or the refusal.
   */
  saveAddress(
    storeId: string,
    token: string,
    addressId: string | null,
    input: CustomerAddressWrite,
  ): Promise<AccountAnswer<OwnCustomerJson>>;
  /**
   * Deletes an address.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param addressId - The address.
   * @returns The customer, or the refusal.
   */
  deleteAddress(
    storeId: string,
    token: string,
    addressId: string,
  ): Promise<AccountAnswer<OwnCustomerJson>>;
  /**
   * Lists a page of the shopper's orders.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param page - The page, from 1.
   * @returns The page, or `null` for no live session.
   */
  listOrders(
    storeId: string,
    token: string,
    page: number,
  ): Promise<JsonOf<CustomerOrderPage> | null>;
  /**
   * Reads one of the shopper's orders.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param number - The order's number.
   * @returns The order, or the refusal (`not_found`, `signed_out`).
   */
  readOrder(
    storeId: string,
    token: string,
    number: number,
  ): Promise<AccountAnswer<CustomerOrderJson>>;
  /**
   * Asks for a return of one of the shopper's orders.
   *
   * @param storeId - The store.
   * @param token - The session's token.
   * @param address - The shopper's address, for the limits.
   * @param number - The order's number.
   * @param input - The units per line, the reason, and the note.
   * @returns The order, or the refusal.
   */
  requestReturn(
    storeId: string,
    token: string,
    address: string | null,
    number: number,
    input: CustomerReturnInput,
  ): Promise<AccountAnswer<CustomerOrderJson>>;
}

/**
 * Creates the Worker's account client.
 *
 * @param env - Where the API is and its token.
 * @param fetcher - The fetch to use (the runtime's; tests pass a fake).
 * @returns The client.
 * @see sendInternalRequest - the requests.
 * @see readCheckoutAnswer - the answers.
 */
export function createAccountApiClient(
  env: PlatformApiEnv,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): AccountApiClient {
  /**
   * Sends a request to an account route of a store and reads its answer.
   *
   * @param storeId - The store.
   * @param path - After `/account`.
   * @param init - The method, body, session token and shopper address.
   * @param init.method - The method.
   * @param init.body - The JSON body.
   * @param init.token - The session's token.
   * @param init.address - The shopper's address.
   * @returns The answer.
   */
  const requestAccountRoute = async <T>(
    storeId: string,
    path: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly token?: string;
      readonly address?: string | null;
    },
  ): Promise<AccountAnswer<T>> => {
    const response = await sendInternalRequest(
      env,
      fetcher,
      `/checkout/v1/stores/${encodeURIComponent(storeId)}/account${path}`,
      {
        ...(init.method ? { method: init.method } : {}),
        ...(init.body === undefined ? {} : { body: init.body }),
        headers: {
          ...(init.token ? { 'X-Customer-Token': init.token } : {}),
          ...(init.address ? { 'X-Client-Address': init.address } : {}),
        },
      },
    );
    // A signed-out answer is a refusal like the others, not a failure of the API.
    if (response.status === 401) return { refused: 'signed_out' };
    if (response.status === 204) return { ok: null as T };
    const answer = await readCheckoutAnswer(response, ACCOUNT_REFUSALS, 'validation');
    return 'ok' in answer ? { ok: answer.ok as T } : answer;
  };
  /**
   * Reads an answer's value, or `null` for a refusal.
   *
   * @param answer - The answer.
   * @returns The value or `null`.
   */
  const readAnswerValue = <T>(answer: AccountAnswer<T>): T | null =>
    'ok' in answer ? answer.ok : null;
  return {
    sendSignInCode: (storeId, address, input) =>
      requestAccountRoute(storeId, '/code', { method: 'POST', body: input, address }),
    signIn: (storeId, address, input) =>
      requestAccountRoute(storeId, '/session', { method: 'POST', body: input, address }),
    async signOut(storeId, token) {
      await requestAccountRoute(storeId, '/session', { method: 'DELETE', token });
    },
    async readCustomer(storeId, token) {
      return readAnswerValue(await requestAccountRoute<OwnCustomerJson>(storeId, '', { token }));
    },
    saveDetails: (storeId, token, input) =>
      requestAccountRoute(storeId, '', { method: 'PUT', body: input, token }),
    saveAddress: (storeId, token, addressId, input) =>
      requestAccountRoute(
        storeId,
        addressId ? `/addresses/${encodeURIComponent(addressId)}` : '/addresses',
        { method: addressId ? 'PUT' : 'POST', body: input, token },
      ),
    deleteAddress: (storeId, token, addressId) =>
      requestAccountRoute(storeId, `/addresses/${encodeURIComponent(addressId)}`, {
        method: 'DELETE',
        token,
      }),
    async listOrders(storeId, token, page) {
      return readAnswerValue(
        await requestAccountRoute<JsonOf<CustomerOrderPage>>(
          storeId,
          `/orders?page=${String(page)}`,
          { token },
        ),
      );
    },
    readOrder: (storeId, token, number) =>
      requestAccountRoute(storeId, `/orders/${String(number)}`, { token }),
    requestReturn: (storeId, token, address, number, input) =>
      requestAccountRoute(storeId, `/orders/${String(number)}/returns`, {
        method: 'POST',
        body: input,
        token,
        address,
      }),
  };
}
