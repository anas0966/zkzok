/**
 * The checkout's routes (P4-04, ADR-0027): the Worker manages a shopper's cart here, with the
 * internal token and the cart's own token in `X-Cart-Token`. A group of its own under
 * `/checkout/v1`: small bodies, writes limited per store and shopper address, never cached,
 * so it can move to its own server without changing code.
 * @module api
 */
import {
  CartError,
  type addCartLine,
  type listCartShippingRates,
  type readCart,
  type saveCartNote,
  type updateCartLineQuantity,
} from '@zkzok/core/cart';
import type { OnlineStoreDependencies } from '@zkzok/core/online-store';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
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

/** Drops the first argument (the dependencies) of a service. */
type WithoutDependencies<F> = F extends (
  dependencies: OnlineStoreDependencies,
  ...rest: infer A
) => infer R
  ? (...args: A) => R
  : never;

/** The cart's services, with their dependencies already given. */
export interface CartServices {
  readonly readCart: WithoutDependencies<typeof readCart>;
  readonly addCartLine: WithoutDependencies<typeof addCartLine>;
  readonly updateCartLineQuantity: WithoutDependencies<typeof updateCartLineQuantity>;
  readonly saveCartNote: WithoutDependencies<typeof saveCartNote>;
  readonly listCartShippingRates: WithoutDependencies<typeof listCartShippingRates>;
}

/** What `registerCheckoutRoutes` needs. */
export interface CheckoutRoutesDependencies {
  /** The token the Worker sends (`STOREFRONT_API_TOKEN`). */
  readonly token: string;
  readonly cart: CartServices;
  /** Counts a write; every write is counted. */
  readonly consumeRateLimit: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
}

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

/** A shipping estimate's destination. */
const ESTIMATE_QUERY = CHOICE_QUERY.extend({
  country: z.string().max(2),
  region: z.string().max(10).optional(),
});

/** The statuses of the cart's refusals. */
const CART_ERROR_STATUS = {
  NOT_FOUND: 404,
  VALIDATION: 400,
  OUT_OF_STOCK: 409,
  LIMIT_REACHED: 409,
} as const;

/** A request's path parameters. */
interface CheckoutRequest {
  Params: { storeId: string; variantId?: string };
  Querystring: Record<string, string | undefined>;
}

/**
 * Reads a request part or answers 400 naming the first field at fault.
 *
 * @param schema - The part's schema.
 * @param value - The part.
 * @param reply - The reply, for the refusal.
 * @returns The parsed part, or `null` once refused.
 */
async function readCheckoutInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
  reply: FastifyReply,
): Promise<z.output<T> | null> {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const field = String(parsed.error.issues[0]?.path[0] ?? 'body');
  await reply.code(400).send({ error: { code: 'validation', field } });
  return null;
}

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
 * Registers the checkout's routes under `/checkout/v1`: read the cart, add a line, change a
 * line's quantity, save the note, and estimate shipping. Every request needs the Worker's
 * token (401 before any service); every write counts against the store and shopper address.
 *
 * @param app - The Fastify server.
 * @param dependencies - The token, the cart's services and the limiter.
 * @returns Nothing; the routes are registered in their own scope.
 * @see isStorefrontTokenValid - the token check.
 */
export function registerCheckoutRoutes(
  app: FastifyInstance,
  { token, cart, consumeRateLimit }: CheckoutRoutesDependencies,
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
        if (error instanceof CartError) {
          return reply.code(CART_ERROR_STATUS[error.code]).send({
            error: {
              code: error.code.toLowerCase(),
              ...(error.field ? { field: error.field } : {}),
            },
          });
        }
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        if (status < 500) {
          return reply.code(status).send({ error: { code: 'bad_request' } });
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
      done();
    },
    { prefix: CHECKOUT_PREFIX },
  );
}
