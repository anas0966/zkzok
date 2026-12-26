/**
 * The Worker's client of the checkout's order routes (P4-05, ADR-0027): quotes the checkout,
 * places an order, reads it by its tracking token (`X-Order-Token`, never in the address),
 * sends or checks its cash-on-delivery code, and pays a card order (P5-05). A refusal comes back as its code and field;
 * an unreachable or failing API throws, as for the cart.
 * @module storefront
 */
import type {
  CheckoutQuote,
  CheckoutSelection,
  ConfirmationCodeSent,
  OrderView,
  PlaceOrderInput,
  PlacedOrder,
} from '@zkzok/core/orders';
import type { PaymentEntry } from '@zkzok/app-sdk/payments';
import type { OrderPaymentState } from '@zkzok/core/payments';
import { readCheckoutAnswer, type CartShopper } from './cart-api.ts';
import { sendInternalRequest, type PlatformApiEnv } from './platform-api.ts';

/** Why the checkout refused a request (the API's `OrderError` codes, and its limits). */
export const CHECKOUT_REFUSALS = [
  'not_found',
  'validation',
  'empty_cart',
  'out_of_stock',
  'currency_unsupported',
  'shipping_unavailable',
  'payment_unavailable',
  'invalid_state',
  'code_invalid',
  'code_expired',
  'code_locked',
  'too_soon',
  'limit_reached',
  'send_failed',
  'rate_limited',
  // Before verification, the store took its 50 orders this month (P5-03).
  'order_limit_reached',
  // The store takes no cards now (P5-05).
  'unavailable',
] as const;
export type CheckoutRefusal = (typeof CHECKOUT_REFUSALS)[number];

/** An answer: what it gave, or why it was refused and on which field. */
export type CheckoutAnswer<T> =
  { readonly ok: T } | { readonly refused: CheckoutRefusal; readonly field?: string };

/** An order as JSON carries it: its times as ISO texts. */
export type OrderViewJson = Omit<OrderView, 'createdAt' | 'confirmedAt' | 'confirmation'> & {
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly confirmation: { readonly recipientMask: string; readonly resendAt: string } | null;
};

/** The Worker's checkout client. */
export interface CheckoutApiClient {
  /**
   * Quotes the checkout for a destination and the choices made.
   *
   * @param storeId - The store.
   * @param shopper - Their cart's token, address, language and market.
   * @param selection - Where, and the rate and way to pay chosen.
   * @returns The quote, or `null` for a store that is not public.
   */
  quoteCheckout(
    storeId: string,
    shopper: CartShopper,
    selection: CheckoutSelection,
  ): Promise<CheckoutQuote | null>;
  /**
   * Places the order.
   *
   * @param storeId - The store.
   * @param shopper - Who orders.
   * @param input - The form's details and choices, and the page's key.
   * @param customerToken - The signed-in shopper's session (P4-08c), if any.
   * @returns The order, or the refusal.
   */
  createOrder(
    storeId: string,
    shopper: CartShopper,
    input: PlaceOrderInput,
    customerToken?: string,
  ): Promise<CheckoutAnswer<PlacedOrder>>;
  /**
   * Reads an order by its tracking token.
   *
   * @param storeId - The store.
   * @param orderToken - The token from the order's address.
   * @returns The order, or `null` when the token opens none.
   */
  readOrder(storeId: string, orderToken: string): Promise<OrderViewJson | null>;
  /**
   * Sends a new cash-on-delivery code.
   *
   * @param storeId - The store.
   * @param orderToken - The order's token.
   * @param address - The shopper's address, for the limits.
   * @param channel - WhatsApp then SMS, or SMS alone.
   * @returns Where it went, or the refusal.
   */
  sendCode(
    storeId: string,
    orderToken: string,
    address: string | null,
    channel: 'whatsapp' | 'sms',
  ): Promise<CheckoutAnswer<ConfirmationCodeSent>>;
  /**
   * Confirms the order with the typed code.
   *
   * @param storeId - The store.
   * @param orderToken - The order's token.
   * @param address - The shopper's address, for the limits.
   * @param code - The typed code.
   * @returns The order's status, or the refusal.
   */
  confirmOrder(
    storeId: string,
    orderToken: string,
    address: string | null,
    code: string,
  ): Promise<CheckoutAnswer<{ readonly status: string }>>;
  /**
   * Starts or resumes a card order's payment (P5-05).
   *
   * @param storeId - The store.
   * @param orderToken - The order's token.
   * @param address - The shopper's address, for the limits.
   * @param returnUrl - Where the provider sends the shopper back.
   * @param fields - Whether the page runs the provider's fields (JavaScript).
   * @returns How the shopper gives their card, or the refusal.
   */
  startPayment(
    storeId: string,
    orderToken: string,
    address: string | null,
    returnUrl: string,
    fields: boolean,
  ): Promise<CheckoutAnswer<PaymentEntry>>;
  /**
   * Reads a card order's payment as the server knows it (P5-05).
   *
   * @param storeId - The store.
   * @param orderToken - The order's token.
   * @returns Its state, or `null` for no card order.
   */
  readPayment(storeId: string, orderToken: string): Promise<OrderPaymentState | null>;
  /**
   * Moves a card order that did not go through to cash on delivery (P5-05, screen 146).
   *
   * @param storeId - The store.
   * @param orderToken - The order's token.
   * @param address - The shopper's address, for the limits.
   * @returns Whether a code was sent, or the refusal.
   */
  moveToCashOnDelivery(
    storeId: string,
    orderToken: string,
    address: string | null,
  ): Promise<CheckoutAnswer<{ readonly codeSent: boolean }>>;
}

/**
 * Creates the Worker's checkout client.
 *
 * @param env - Where the API is and its token.
 * @param fetcher - The fetch to use (the runtime's; tests pass a fake).
 * @returns The client.
 * @see sendInternalRequest - the requests.
 * @see readCheckoutAnswer - the answers.
 */
export function createCheckoutApiClient(
  env: PlatformApiEnv,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
): CheckoutApiClient {
  /**
   * Sends a request to an order route of a store.
   *
   * @param storeId - The store.
   * @param path - After the store, with its query.
   * @param init - The method, body and headers.
   * @param init.method - The method.
   * @param init.body - The JSON body.
   * @param init.headers - Extra headers.
   * @returns The response.
   */
  const sendOrderRequest = (
    storeId: string,
    path: string,
    init: {
      readonly method?: string;
      readonly body?: unknown;
      readonly headers: Readonly<Record<string, string>>;
    },
  ) =>
    sendInternalRequest(env, fetcher, `/checkout/v1/stores/${encodeURIComponent(storeId)}${path}`, {
      ...(init.method ? { method: init.method } : {}),
      ...(init.body === undefined ? {} : { body: init.body }),
      headers: init.headers,
    });
  /**
   * The headers that say who asks.
   *
   * @param shopper - Their cart and address.
   * @returns The headers.
   */
  const buildShopperHeaders = (shopper: Pick<CartShopper, 'token' | 'address'>) => ({
    ...(shopper.token ? { 'X-Cart-Token': shopper.token } : {}),
    ...(shopper.address ? { 'X-Client-Address': shopper.address } : {}),
  });
  /**
   * The headers of an order's request.
   *
   * @param orderToken - The order's token.
   * @param address - The shopper's address.
   * @returns The headers.
   */
  const buildOrderHeaders = (orderToken: string, address: string | null) => ({
    'X-Order-Token': orderToken,
    ...buildShopperHeaders({ token: null, address }),
  });
  /**
   * Reads an order route's answer.
   *
   * @param response - The API's response.
   * @returns Its body, or the refusal.
   */
  const read = async <T>(response: Response): Promise<CheckoutAnswer<T>> => {
    const answer = await readCheckoutAnswer(response, CHECKOUT_REFUSALS, 'validation');
    return 'ok' in answer ? { ok: answer.ok as T } : answer;
  };
  return {
    async quoteCheckout(storeId, shopper, selection) {
      const query = new URLSearchParams({
        locale: shopper.locale,
        market: shopper.market,
        country: selection.country,
        ...(selection.region ? { region: selection.region } : {}),
        ...(selection.rateId ? { rateId: selection.rateId } : {}),
        ...(selection.paymentMethod ? { paymentMethod: selection.paymentMethod } : {}),
      });
      const answer = await read<CheckoutQuote>(
        await sendOrderRequest(storeId, `/checkout?${query.toString()}`, {
          headers: buildShopperHeaders(shopper),
        }),
      );
      return 'ok' in answer ? answer.ok : null;
    },
    async createOrder(storeId, shopper, input, customerToken) {
      const query = new URLSearchParams({ locale: shopper.locale, market: shopper.market });
      return read(
        await sendOrderRequest(storeId, `/orders?${query.toString()}`, {
          method: 'POST',
          body: input,
          headers: {
            ...buildShopperHeaders(shopper),
            ...(customerToken ? { 'X-Customer-Token': customerToken } : {}),
          },
        }),
      );
    },
    async readOrder(storeId, orderToken) {
      const answer = await read<OrderViewJson>(
        await sendOrderRequest(storeId, '/order', { headers: buildOrderHeaders(orderToken, null) }),
      );
      return 'ok' in answer ? answer.ok : null;
    },
    async sendCode(storeId, orderToken, address, channel) {
      return read(
        await sendOrderRequest(storeId, '/order/code', {
          method: 'POST',
          body: { channel },
          headers: buildOrderHeaders(orderToken, address),
        }),
      );
    },
    async confirmOrder(storeId, orderToken, address, code) {
      return read(
        await sendOrderRequest(storeId, '/order/confirm', {
          method: 'POST',
          body: { code },
          headers: buildOrderHeaders(orderToken, address),
        }),
      );
    },
    async startPayment(storeId, orderToken, address, returnUrl, fields) {
      return read(
        await sendOrderRequest(storeId, '/order/payment', {
          method: 'POST',
          body: { returnUrl, fields },
          headers: buildOrderHeaders(orderToken, address),
        }),
      );
    },
    async readPayment(storeId, orderToken) {
      const answer = await read<OrderPaymentState>(
        await sendOrderRequest(storeId, '/order/payment', {
          headers: buildOrderHeaders(orderToken, null),
        }),
      );
      return 'ok' in answer ? answer.ok : null;
    },
    async moveToCashOnDelivery(storeId, orderToken, address) {
      return read(
        await sendOrderRequest(storeId, '/order/cash-on-delivery', {
          method: 'POST',
          headers: buildOrderHeaders(orderToken, address),
        }),
      );
    },
  };
}
