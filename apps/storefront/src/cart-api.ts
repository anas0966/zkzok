/**
 * The Worker's client of the checkout's cart routes (P4-04, ADR-0027): reads and changes a
 * shopper's cart with the shared token, the cart's token (`X-Cart-Token`) and the shopper's
 * address (`X-Client-Address`, for the API's write limit). A refusal comes back as its code;
 * an unreachable or failing API throws, as for the store's reads.
 * @module storefront
 */
import type {
  CartCheckoutContactInput,
  CartLineAdded,
  CartShippingEstimate,
  PricedCart,
  RestoredCart,
} from '@zkzok/core/cart';
import {
  PlatformApiUnavailableError,
  sendInternalRequest,
  type PlatformApiEnv,
} from './platform-api.ts';

/** Why the cart refused a change. */
export type CartRefusal =
  'not_found' | 'validation' | 'out_of_stock' | 'limit_reached' | 'rate_limited';

/** A change's answer: what it gave, or why it was refused. */
export type CartAnswer<T> = { readonly ok: T } | { readonly refused: CartRefusal };

/** Who asks: the cart's token, the shopper's address, language and market. */
export interface CartShopper {
  readonly token: string | null;
  readonly address: string | null;
  readonly locale: string;
  readonly market: string;
}

/** The Worker's cart client. */
export interface CartApiClient {
  /**
   * Reads the shopper's cart, priced in their market.
   *
   * @param storeId - The store.
   * @param shopper - Their token, address, language and market.
   * @returns The cart, or null when the store is not public.
   */
  readCart(storeId: string, shopper: CartShopper): Promise<PricedCart | null>;
  /**
   * Adds units of a variant; the first line creates the cart and its token.
   *
   * @param storeId - The store.
   * @param shopper - Who asks.
   * @param line - The variant and the units.
   * @returns What was added and the new token, or the refusal.
   */
  addLine(
    storeId: string,
    shopper: CartShopper,
    line: { readonly variantId: string; readonly quantity: number },
  ): Promise<CartAnswer<CartLineAdded>>;
  /**
   * Changes a line's quantity (0 removes it).
   *
   * @param storeId - The store.
   * @param shopper - Who asks.
   * @param variantId - The line's variant.
   * @param quantity - The new quantity.
   * @returns The cart, or the refusal.
   */
  updateLine(
    storeId: string,
    shopper: CartShopper,
    variantId: string,
    quantity: number,
  ): Promise<CartAnswer<PricedCart>>;
  /**
   * Saves the order note.
   *
   * @param storeId - The store.
   * @param shopper - Who asks.
   * @param note - The note.
   * @returns The cart, or the refusal.
   */
  saveNote(storeId: string, shopper: CartShopper, note: string): Promise<CartAnswer<PricedCart>>;
  /**
   * Lists the shipping rates the cart may use for a country and governorate.
   *
   * @param storeId - The store.
   * @param shopper - Who asks.
   * @param destination - The country and governorate.
   * @param destination.country - ISO 3166-1.
   * @param destination.region - ISO 3166-2, if chosen.
   * @returns The estimate, or the refusal.
   */
  listShippingRates(
    storeId: string,
    shopper: CartShopper,
    destination: { readonly country: string; readonly region: string | null },
  ): Promise<CartAnswer<CartShippingEstimate>>;
  /**
   * Keeps the contact typed at the checkout with the cart, for its reminder (P4-10).
   *
   * @param storeId - The store.
   * @param shopper - Who asks (their cart).
   * @param contact - The email, phone and name typed.
   * @returns Whether it was kept.
   */
  saveCheckoutContact(
    storeId: string,
    shopper: CartShopper,
    contact: CartCheckoutContactInput,
  ): Promise<boolean>;
  /**
   * Brings back the cart a reminder link names, under a new token.
   *
   * @param storeId - The store.
   * @param shopper - Who asks (their address).
   * @param token - The link's token.
   * @returns The cart's new token and units, or `null` when the link opens none.
   */
  restoreFromReminder(
    storeId: string,
    shopper: CartShopper,
    token: string,
  ): Promise<RestoredCart | null>;
  /**
   * Stops the store's cart reminders for the contact a reminder link was sent to.
   *
   * @param storeId - The store.
   * @param shopper - Who asks (their address).
   * @param token - The link's token.
   * @returns Whether the link named a checkout.
   */
  stopReminders(storeId: string, shopper: CartShopper, token: string): Promise<boolean>;
}

/** The refusals the API names, by their `error.code`. */
const KNOWN_REFUSALS: readonly CartRefusal[] = [
  'not_found',
  'validation',
  'out_of_stock',
  'limit_reached',
  'rate_limited',
];

/**
 * Reads a checkout route's answer: its body, or the refusal its error names (and its field),
 * one of those the caller knows, else `fallback`.
 *
 * @param response - The API's response.
 * @param known - The refusals the caller handles.
 * @param fallback - The refusal for any other.
 * @returns The answer.
 * @throws PlatformApiUnavailableError for a failure that is no refusal (5xx, 401).
 */
export async function readCheckoutAnswer<R extends string>(
  response: Response,
  known: readonly R[],
  fallback: R,
): Promise<{ readonly ok: unknown } | { readonly refused: R; readonly field?: string }> {
  if (response.ok) return { ok: await response.json() };
  if (response.status >= 500 || response.status === 401) {
    throw new PlatformApiUnavailableError(`status ${String(response.status)}`);
  }
  const body = (await response.json().catch(() => null)) as {
    error?: { code?: string; field?: string };
  } | null;
  const code = body?.error?.code as R | undefined;
  const field = body?.error?.field;
  return {
    refused: code && known.includes(code) ? code : fallback,
    ...(typeof field === 'string' ? { field } : {}),
  };
}

/**
 * Reads a cart route's answer: its body, or the refusal its error names.
 *
 * @param response - The API's response.
 * @returns The answer.
 * @throws PlatformApiUnavailableError for a failure that is no refusal (5xx, 401).
 * @see readCheckoutAnswer - the reading.
 */
async function readCartAnswer<T>(response: Response): Promise<CartAnswer<T>> {
  const answer = await readCheckoutAnswer(response, KNOWN_REFUSALS, 'validation');
  return 'ok' in answer ? { ok: answer.ok as T } : { refused: answer.refused };
}

/**
 * Creates the Worker's cart client.
 *
 * @param env - Where the API is and its token.
 * @param fetcher - The fetch to use (the runtime's; tests pass a fake).
 * @returns The client.
 * @see sendInternalRequest - the requests.
 */
export function createCartApiClient(
  env: PlatformApiEnv,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): CartApiClient {
  /**
   * Sends a request to a cart route of a store, as the shopper.
   *
   * @param storeId - The store.
   * @param shopper - Who asks.
   * @param path - After `/cart`.
   * @param init - The method and body, and extra query values.
   * @param init.method - The method.
   * @param init.body - The JSON body.
   * @param init.query - Extra query values.
   * @returns The response.
   */
  const sendCartRequest = (
    storeId: string,
    shopper: CartShopper,
    path: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly query?: Readonly<Record<string, string>>;
    } = {},
  ) => {
    const query = new URLSearchParams({
      locale: shopper.locale,
      market: shopper.market,
      ...init.query,
    });
    return sendInternalRequest(
      env,
      fetcher,
      `/checkout/v1/stores/${encodeURIComponent(storeId)}/cart${path}?${query.toString()}`,
      {
        ...(init.method ? { method: init.method } : {}),
        ...(init.body === undefined ? {} : { body: init.body }),
        headers: {
          ...(shopper.token ? { 'X-Cart-Token': shopper.token } : {}),
          ...(shopper.address ? { 'X-Client-Address': shopper.address } : {}),
        },
      },
    );
  };
  return {
    async readCart(storeId, shopper) {
      const answer = await readCartAnswer<PricedCart>(await sendCartRequest(storeId, shopper, ''));
      return 'ok' in answer ? answer.ok : null;
    },
    async addLine(storeId, shopper, line) {
      return readCartAnswer(
        await sendCartRequest(storeId, shopper, '/lines', { method: 'POST', body: line }),
      );
    },
    async updateLine(storeId, shopper, variantId, quantity) {
      return readCartAnswer(
        await sendCartRequest(storeId, shopper, `/lines/${encodeURIComponent(variantId)}`, {
          method: 'PUT',
          body: { quantity },
        }),
      );
    },
    async saveNote(storeId, shopper, note) {
      return readCartAnswer(
        await sendCartRequest(storeId, shopper, '/note', { method: 'PUT', body: { note } }),
      );
    },
    async saveCheckoutContact(storeId, shopper, contact) {
      const answer = await readCartAnswer<{ saved: boolean }>(
        await sendCartRequest(storeId, shopper, '/contact', { method: 'PUT', body: contact }),
      );
      return 'ok' in answer && answer.ok.saved;
    },
    async restoreFromReminder(storeId, shopper, token) {
      const answer = await readCartAnswer<RestoredCart>(
        await sendCartRequest(storeId, { ...shopper, token: null }, '/recover', {
          method: 'POST',
          body: { token },
        }),
      );
      return 'ok' in answer ? answer.ok : null;
    },
    async stopReminders(storeId, shopper, token) {
      const answer = await readCartAnswer<{ stopped: boolean }>(
        await sendCartRequest(storeId, { ...shopper, token: null }, '/unsubscribe', {
          method: 'POST',
          body: { token },
        }),
      );
      return 'ok' in answer && answer.ok.stopped;
    },
    async listShippingRates(storeId, shopper, destination) {
      return readCartAnswer(
        await sendCartRequest(storeId, shopper, '/shipping-estimate', {
          query: {
            country: destination.country,
            ...(destination.region ? { region: destination.region } : {}),
          },
        }),
      );
    },
  };
}
