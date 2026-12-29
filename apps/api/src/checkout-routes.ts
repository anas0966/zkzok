/**
 * The checkout's routes (P4-04, P4-05, ADR-0027): the Worker manages a shopper's cart here,
 * quotes the checkout, places orders and confirms them, with the internal token, the cart's
 * own token in `X-Cart-Token` and an order's tracking token in `X-Order-Token` (never in the
 * address, so never in a log). A group of its own under
 * `/checkout/v1`: small bodies, writes limited per store and shopper address, never cached,
 * so it can move to its own server without changing code.
 * @module api
 */
import {
  CartError,
  type addCartLine,
  type listCartShippingRates,
  type readCart,
  type applyCartReminderOptOut,
  type restoreCartFromReminder,
  type saveCartCheckoutContact,
  type saveCartNote,
  type updateCartLineQuantity,
} from '@zkzok/core/cart';
import {
  OrderError,
  PAYMENT_METHODS,
  type calculateCheckoutQuote,
  type confirmOrderWithCode,
  type moveOrderToCashOnDelivery,
  type createOrder,
  type readOrderByTrackingToken,
  type sendOrderConfirmationCode,
} from '@zkzok/core/orders';
import { CustomerError } from '@zkzok/core/customers';
import { PaymentError, type PaymentErrorCode, type OrderPaymentState } from '@zkzok/core/payments';
import type { PaymentEntry } from '@zkzok/app-sdk/payments';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  readCustomerTokenHeader,
  registerAccountRoutes,
  type AccountServices,
} from './account-routes.ts';
import { z } from 'zod';
import {
  checkCheckoutLimit,
  readCheckoutInput,
  type CheckoutRequest,
  type WithoutDependencies,
} from './checkout-input.ts';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';
import { isStorefrontTokenValid } from './storefront-routes.ts';

/** Where the routes live. */
const CHECKOUT_PREFIX = '/checkout/v1';

/** The largest body a checkout request carries: 16 KiB. */
const CHECKOUT_BODY_LIMIT = 16_384;

/** The route options of a write: its body limit. */
const LIMITED_BODY = { bodyLimit: CHECKOUT_BODY_LIMIT };

/** Cart writes per store and shopper address: 120 a minute. */
const CART_WRITES: RateLimitRule = { window: 60, max: 120 };

/** Orders placed per store and shopper address: 10 in 10 minutes. */
const ORDER_WRITES: RateLimitRule = { window: 600, max: 10 };

/** Codes typed per store and shopper address: 20 in 10 minutes (each code allows 5). */
const CODE_TRIES: RateLimitRule = { window: 600, max: 20 };

/** The cart's services, with their dependencies already given. */
export interface CartServices {
  readonly readCart: WithoutDependencies<typeof readCart>;
  readonly addCartLine: WithoutDependencies<typeof addCartLine>;
  readonly updateCartLineQuantity: WithoutDependencies<typeof updateCartLineQuantity>;
  readonly saveCartNote: WithoutDependencies<typeof saveCartNote>;
  readonly listCartShippingRates: WithoutDependencies<typeof listCartShippingRates>;
  /** The started checkout's contact and its reminder's links (P4-10). */
  readonly saveCartCheckoutContact: WithoutDependencies<typeof saveCartCheckoutContact>;
  readonly restoreCartFromReminder: WithoutDependencies<typeof restoreCartFromReminder>;
  readonly applyCartReminderOptOut: WithoutDependencies<typeof applyCartReminderOptOut>;
}

/** The orders' services (P4-05), with their dependencies already given. */
export interface OrderServices {
  readonly calculateCheckoutQuote: WithoutDependencies<typeof calculateCheckoutQuote>;
  readonly createOrder: WithoutDependencies<typeof createOrder>;
  readonly readOrderByTrackingToken: WithoutDependencies<typeof readOrderByTrackingToken>;
  readonly sendOrderConfirmationCode: WithoutDependencies<typeof sendOrderConfirmationCode>;
  readonly confirmOrderWithCode: WithoutDependencies<typeof confirmOrderWithCode>;
  /** A card order to cash on delivery (P5-05, screen 146). */
  readonly moveOrderToCashOnDelivery: WithoutDependencies<typeof moveOrderToCashOnDelivery>;
}

/** What `registerCheckoutRoutes` needs. */
export interface CheckoutRoutesDependencies {
  /** The token the Worker sends (`STOREFRONT_API_TOKEN`). */
  readonly token: string;
  readonly cart: CartServices;
  readonly orders: OrderServices;
  /** The shopper's account (P4-08c). */
  readonly account: AccountServices;
  /** Counts a write; every write is counted. */
  readonly consumeRateLimit: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
  /** A card order's payment (P5-05); no card routes without it. */
  readonly payments?: CheckoutPaymentServices;
}

/** A card order's payment, by the order's tracking token (P5-05). */
export interface CheckoutPaymentServices {
  /**
   * Starts or resumes the order's card payment.
   *
   * @param storeId - The store.
   * @param token - The order's tracking token.
   * @param returnUrl - Where the provider sends the shopper back.
   * @param canRunFields - Whether the page runs the provider's fields.
   * @returns How the shopper gives their card.
   */
  readonly startPayment: (
    storeId: string,
    token: string,
    returnUrl: string,
    canRunFields: boolean,
  ) => Promise<PaymentEntry>;
  /**
   * Reads the order's card payment, as the server knows it.
   *
   * @param storeId - The store.
   * @param token - The order's tracking token.
   * @returns Its state.
   */
  readonly readPayment: (storeId: string, token: string) => Promise<OrderPaymentState>;
}

/** The statuses of the payments' refusals (P5-05). */
const PAYMENT_ERROR_STATUS = {
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  UNAVAILABLE: 409,
  INVALID_SIGNATURE: 400,
  VALIDATION: 400,
  // The connection's refusals (P5-06) never reach the checkout; mapped for completeness.
  FORBIDDEN: 403,
  CREDENTIALS_INVALID: 409,
  MODE_MISMATCH: 409,
  PROVIDER_UNREACHABLE: 503,
} as const satisfies Record<PaymentErrorCode, number>;

/** The start of a card payment: where to come back, and whether the page runs fields. */
const PAYMENT_BODY = z.object({
  returnUrl: z.url({ protocol: /^https?$/u }).max(500),
  fields: z.boolean(),
});

/** The shopper's language and market, from the query. */
const CHOICE_QUERY = z.object({
  locale: z.string().max(10).optional(),
  market: z.string().max(10).optional(),
});

/** A line to add. */
const LINE_BODY = z.object({ variantId: z.string().max(64), quantity: z.number().int() });

/** A line's new quantity. */
const QUANTITY_BODY = z.object({ quantity: z.number().int() });

/** The order note. */
const NOTE_BODY = z.object({ note: z.string().max(10_000) });

/** The contact typed at the checkout (P4-10); the service drops what does not read. */
const CONTACT_BODY = z.object({
  email: z.string().max(320).nullish(),
  phone: z.string().max(40).nullish(),
  firstName: z.string().max(200).nullish(),
  lastName: z.string().max(200).nullish(),
});

/** A reminder link's token. */
const REMINDER_BODY = z.object({ token: z.string().max(64) });

/** A shipping estimate's destination. */
const ESTIMATE_QUERY = CHOICE_QUERY.extend({
  country: z.string().max(2),
  region: z.string().max(10).optional(),
});

/** The checkout's destination and choices. */
const QUOTE_QUERY = CHOICE_QUERY.extend({
  country: z.string().max(2),
  region: z.string().max(10).optional(),
  rateId: z.string().max(64).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
});

/** A short optional text of the order form. */
const ORDER_TEXT = z.string().max(500).nullish();

/** An order to place, as the checkout form sends it (the service checks each field). */
const ORDER_BODY = z.object({
  idempotencyKey: z.string().max(64),
  email: ORDER_TEXT,
  phone: z.string().max(40),
  firstName: z.string().max(200),
  lastName: z.string().max(200),
  company: ORDER_TEXT,
  address1: z.string().max(200),
  address2: ORDER_TEXT,
  city: z.string().max(200),
  region: ORDER_TEXT,
  postalCode: ORDER_TEXT,
  country: z.string().max(2),
  note: z.string().max(1000).nullish(),
  marketingConsent: z.boolean().nullish(),
  rateId: z.string().max(64),
  paymentMethod: z.enum(PAYMENT_METHODS),
});

/** Where to send a new code. */
const CODE_BODY = z.object({ channel: z.enum(['whatsapp', 'sms']).optional() });

/** A typed code. */
const CONFIRM_BODY = z.object({ code: z.string().max(20) });

/** The statuses of the cart's refusals. */
const CART_ERROR_STATUS = {
  NOT_FOUND: 404,
  VALIDATION: 400,
  OUT_OF_STOCK: 409,
  LIMIT_REACHED: 409,
  FORBIDDEN: 403,
  ARCHIVED: 409,
} as const;

/** The statuses of the account's refusals (P4-08c); a session that is not live is 401. */
const CUSTOMER_ERROR_STATUS = {
  NOT_FOUND: 404,
  FORBIDDEN: 401,
  INVALID_STATE: 409,
  VALIDATION: 400,
  TOO_SOON: 429,
  LIMIT_REACHED: 429,
  SEND_FAILED: 503,
  CODE_INVALID: 422,
  CODE_EXPIRED: 422,
  CODE_LOCKED: 422,
} as const;

/** The statuses of the orders' refusals. */
const ORDER_ERROR_STATUS = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  ARCHIVED: 404,
  VALIDATION: 400,
  EMPTY_CART: 409,
  OUT_OF_STOCK: 409,
  CURRENCY_UNSUPPORTED: 409,
  SHIPPING_UNAVAILABLE: 409,
  PAYMENT_UNAVAILABLE: 409,
  INVALID_STATE: 409,
  CODE_INVALID: 422,
  CODE_EXPIRED: 422,
  CODE_LOCKED: 422,
  TOO_SOON: 429,
  LIMIT_REACHED: 429,
  SEND_FAILED: 503,
  ORDER_LIMIT_REACHED: 409,
  STORE_CLOSED: 409,
  CARRIER_FAILED: 502,
} as const;

/**
 * Reads the shopper's language and market from the query, without the absent ones.
 *
 * @param query - The query.
 * @returns The choice.
 */
function readShopperChoice(query: Record<string, string | undefined>): {
  locale?: string;
  market?: string;
} {
  const choice = CHOICE_QUERY.safeParse(query);
  if (!choice.success) return {};
  return {
    ...(choice.data.locale ? { locale: choice.data.locale } : {}),
    ...(choice.data.market ? { market: choice.data.market } : {}),
  };
}

/**
 * Reads the cart's token from its header.
 *
 * @param request - The request.
 * @returns The token, or `null`.
 */
function readCartToken(request: FastifyRequest): string | null {
  const header = request.headers['x-cart-token'];
  return typeof header === 'string' && header.length > 0 && header.length <= 100 ? header : null;
}

/**
 * Reads an order's tracking token from its header.
 *
 * @param request - The request.
 * @returns The token, or `''` (which opens no order).
 */
function readOrderToken(request: FastifyRequest): string {
  const header = request.headers['x-order-token'];
  return typeof header === 'string' && header.length <= 100 ? header : '';
}

/**
 * Reads the status of a refusal of the cart, the orders or the account.
 *
 * @param error - What was thrown.
 * @returns The status, or `null` for an error none of them refused with.
 */
function readCheckoutErrorStatus(error: unknown): number | null {
  if (error instanceof CartError) return CART_ERROR_STATUS[error.code];
  if (error instanceof OrderError) return ORDER_ERROR_STATUS[error.code];
  if (error instanceof CustomerError) return CUSTOMER_ERROR_STATUS[error.code];
  if (error instanceof PaymentError) return PAYMENT_ERROR_STATUS[error.code];
  return null;
}

/**
 * Registers the checkout's routes under `/checkout/v1`: read the cart, add a line, change a
 * line's quantity, save the note, estimate shipping (P4-04); keep the checkout's contact, bring
 * a cart back from its reminder and stop the reminders (P4-10); quote the checkout, place an
 * order, read it, send its code again and confirm it (P4-05); the shopper's account (P4-08c). Every request needs the Worker's
 * token (401 before any service); every write counts against the store and shopper address.
 *
 * @param app - The Fastify server.
 * @param dependencies - The token, the cart's and orders' services and the limiter.
 * @returns Nothing; the routes are registered in their own scope.
 * @see isStorefrontTokenValid - the token check.
 * @see registerAccountRoutes - the shopper's account routes.
 */
export function registerCheckoutRoutes(
  app: FastifyInstance,
  { token, cart, orders, account, consumeRateLimit, payments }: CheckoutRoutesDependencies,
): void {
  void app.register(
    (scope, _options, done) => {
      scope.addHook('onRequest', async (request, reply) => {
        if (!isStorefrontTokenValid(request.headers.authorization, token)) {
          await reply.code(401).send({ error: { code: 'unauthorized' } });
          return;
        }
        if (request.method === 'GET') return;
        const { storeId } = request.params as { storeId?: string };
        const address = request.headers['x-client-address'];
        const decision = await consumeRateLimit(
          `checkout-write:${storeId ?? 'none'}:${typeof address === 'string' ? address.slice(0, 64) : 'unknown'}`,
          CART_WRITES,
        );
        if (!decision.allowed) {
          await reply
            .code(429)
            .header('retry-after', String(decision.retryAfter ?? CART_WRITES.window))
            .send({ error: { code: 'rate_limited' } });
        }
      });
      scope.addHook('onSend', (_request, reply, payload, next) => {
        void reply.header('cache-control', 'no-store');
        next(null, payload);
      });
      scope.setErrorHandler((error, request, reply) => {
        const status = readCheckoutErrorStatus(error);
        if (status !== null) {
          const known = error as CartError | OrderError | CustomerError | PaymentError;
          // A customer refused for no live session reads as signed out.
          const code =
            known instanceof CustomerError && known.code === 'FORBIDDEN'
              ? 'signed_out'
              : known.code.toLowerCase();
          return reply.code(status).send({
            error: {
              code,
              ...(known.field ? { field: known.field } : {}),
            },
          });
        }
        const given = (error as { statusCode?: number }).statusCode ?? 500;
        if (given < 500) {
          return reply.code(given).send({ error: { code: 'bad_request' } });
        }
        request.log.error({ err: error }, 'checkout request failed');
        return reply.code(500).send({ error: { code: 'internal_error', requestId: request.id } });
      });
      scope.get<CheckoutRequest>('/stores/:storeId/cart', async (request, reply) =>
        reply.send(
          await cart.readCart(
            request.params.storeId,
            readCartToken(request),
            readShopperChoice(request.query),
          ),
        ),
      );
      scope.post<CheckoutRequest>(
        '/stores/:storeId/cart/lines',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(LINE_BODY, request.body, reply);
          if (!body) return reply;
          return reply.send(
            await cart.addCartLine(
              request.params.storeId,
              readCartToken(request),
              body,
              readShopperChoice(request.query),
            ),
          );
        },
      );
      scope.put<CheckoutRequest>(
        '/stores/:storeId/cart/lines/:variantId',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(QUANTITY_BODY, request.body, reply);
          if (!body) return reply;
          const cartToken = readCartToken(request);
          if (!cartToken) return reply.code(404).send({ error: { code: 'not_found' } });
          return reply.send(
            await cart.updateCartLineQuantity(
              request.params.storeId,
              cartToken,
              request.params.variantId ?? '',
              body.quantity,
              readShopperChoice(request.query),
            ),
          );
        },
      );
      scope.put<CheckoutRequest>(
        '/stores/:storeId/cart/note',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(NOTE_BODY, request.body, reply);
          if (!body) return reply;
          const cartToken = readCartToken(request);
          if (!cartToken) return reply.code(404).send({ error: { code: 'not_found' } });
          return reply.send(
            await cart.saveCartNote(
              request.params.storeId,
              cartToken,
              body.note,
              readShopperChoice(request.query),
            ),
          );
        },
      );
      scope.put<CheckoutRequest>(
        '/stores/:storeId/cart/contact',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(CONTACT_BODY, request.body, reply);
          if (!body) return reply;
          const cartToken = readCartToken(request);
          if (!cartToken) return reply.code(404).send({ error: { code: 'not_found' } });
          const saved = await cart.saveCartCheckoutContact(
            request.params.storeId,
            cartToken,
            body,
            readShopperChoice(request.query),
          );
          return reply.send({ saved });
        },
      );
      scope.post<CheckoutRequest>(
        '/stores/:storeId/cart/recover',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(REMINDER_BODY, request.body, reply);
          if (!body) return reply;
          const restored = await cart.restoreCartFromReminder(request.params.storeId, body.token);
          if (!restored) return reply.code(404).send({ error: { code: 'not_found' } });
          return reply.send(restored);
        },
      );
      scope.post<CheckoutRequest>(
        '/stores/:storeId/cart/unsubscribe',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(REMINDER_BODY, request.body, reply);
          if (!body) return reply;
          const stopped = await cart.applyCartReminderOptOut(request.params.storeId, body.token);
          return reply.send({ stopped });
        },
      );
      scope.get<CheckoutRequest>(
        '/stores/:storeId/cart/shipping-estimate',
        async (request, reply) => {
          const query = await readCheckoutInput(ESTIMATE_QUERY, request.query, reply);
          if (!query) return reply;
          return reply.send(
            await cart.listCartShippingRates(
              request.params.storeId,
              readCartToken(request),
              { country: query.country, region: query.region ?? null },
              readShopperChoice(request.query),
            ),
          );
        },
      );
      scope.get<CheckoutRequest>('/stores/:storeId/checkout', async (request, reply) => {
        const query = await readCheckoutInput(QUOTE_QUERY, request.query, reply);
        if (!query) return reply;
        return reply.send(
          await orders.calculateCheckoutQuote(
            request.params.storeId,
            readCartToken(request),
            {
              country: query.country,
              region: query.region ?? null,
              rateId: query.rateId ?? null,
              paymentMethod: query.paymentMethod ?? null,
            },
            readShopperChoice(request.query),
          ),
        );
      });
      scope.post<CheckoutRequest>(
        '/stores/:storeId/orders',
        LIMITED_BODY,
        async (request, reply) => {
          if (
            !(await checkCheckoutLimit(
              request,
              reply,
              consumeRateLimit,
              'checkout-order',
              ORDER_WRITES,
            ))
          ) {
            return reply;
          }
          const body = await readCheckoutInput(ORDER_BODY, request.body, reply);
          if (!body) return reply;
          return reply.code(201).send(
            await orders.createOrder(
              request.params.storeId,
              readCartToken(request),
              // A signed-in shopper's order joins their account (P4-08c).
              { ...body, customerToken: readCustomerTokenHeader(request) || null },
              readShopperChoice(request.query),
            ),
          );
        },
      );
      if (payments) {
        scope.post<CheckoutRequest>(
          '/stores/:storeId/order/payment',
          LIMITED_BODY,
          async (request, reply) => {
            if (
              !(await checkCheckoutLimit(
                request,
                reply,
                consumeRateLimit,
                'checkout-payment',
                ORDER_WRITES,
              ))
            ) {
              return reply;
            }
            const body = await readCheckoutInput(PAYMENT_BODY, request.body, reply);
            if (!body) return reply;
            return reply.send(
              await payments.startPayment(
                request.params.storeId,
                readOrderToken(request),
                body.returnUrl,
                body.fields,
              ),
            );
          },
        );
        scope.get<CheckoutRequest>('/stores/:storeId/order/payment', async (request, reply) =>
          reply.send(await payments.readPayment(request.params.storeId, readOrderToken(request))),
        );
      }
      scope.get<CheckoutRequest>('/stores/:storeId/order', async (request, reply) =>
        reply.send(
          await orders.readOrderByTrackingToken(request.params.storeId, readOrderToken(request)),
        ),
      );
      scope.post<CheckoutRequest>(
        '/stores/:storeId/order/code',
        LIMITED_BODY,
        async (request, reply) => {
          const body = await readCheckoutInput(CODE_BODY, request.body, reply);
          if (!body) return reply;
          return reply.send(
            await orders.sendOrderConfirmationCode(
              request.params.storeId,
              readOrderToken(request),
              body.channel ?? 'whatsapp',
            ),
          );
        },
      );
      // A card order that did not go through is paid on delivery instead (P5-05, screen 146).
      scope.post<CheckoutRequest>(
        '/stores/:storeId/order/cash-on-delivery',
        LIMITED_BODY,
        async (request, reply) => {
          if (
            !(await checkCheckoutLimit(
              request,
              reply,
              consumeRateLimit,
              'checkout-payment',
              ORDER_WRITES,
            ))
          ) {
            return reply;
          }
          return reply.send(
            await orders.moveOrderToCashOnDelivery(request.params.storeId, readOrderToken(request)),
          );
        },
      );
      scope.post<CheckoutRequest>(
        '/stores/:storeId/order/confirm',
        LIMITED_BODY,
        async (request, reply) => {
          if (
            !(await checkCheckoutLimit(
              request,
              reply,
              consumeRateLimit,
              'checkout-code',
              CODE_TRIES,
            ))
          ) {
            return reply;
          }
          const body = await readCheckoutInput(CONFIRM_BODY, request.body, reply);
          if (!body) return reply;
          const status = await orders.confirmOrderWithCode(
            request.params.storeId,
            readOrderToken(request),
            body.code,
          );
          return reply.send({ status });
        },
      );
      registerAccountRoutes(scope, account, consumeRateLimit);
      done();
    },
    { prefix: CHECKOUT_PREFIX },
  );
}
