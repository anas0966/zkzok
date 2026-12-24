/**
 * The shopper's account routes (P4-08c; screens 32–35, 124), in the checkout's group under
 * `/checkout/v1`: a sign-in code and the session it opens, the shopper's own details,
 * addresses and orders, and a return they ask for. The session's token travels in
 * `X-Customer-Token` (the Worker keeps it in an HttpOnly cookie), never in the address; every
 * read and change is the session customer's own, so an id sent by the shopper reaches nothing
 * else.
 * @module api
 */
import type {
  confirmCustomerSignIn,
  deleteOwnCustomerAddress,
  readCustomerSession,
  readOwnCustomer,
  revokeCustomerSession,
  saveOwnCustomerAddress,
  saveOwnCustomerDetails,
  sendCustomerSignInCode,
} from '@zkzok/core/customers';
import type {
  listCustomerOrders,
  readCustomerOrder,
  requestCustomerOrderReturn,
} from '@zkzok/core/orders';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  checkCheckoutLimit,
  readCheckoutInput,
  type CheckoutRequest,
  type WithoutDependencies,
} from './checkout-input.ts';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Sign-in codes asked per store and shopper address: 10 in 10 minutes. */
const SIGN_IN_SENDS: RateLimitRule = { window: 600, max: 10 };

/** Sign-in codes typed per store and shopper address: 20 in 10 minutes (each code allows 5). */
const SIGN_IN_TRIES: RateLimitRule = { window: 600, max: 20 };

/** Return requests per store and shopper address: 10 an hour. */
const RETURN_REQUESTS: RateLimitRule = { window: 3600, max: 10 };

/** The route options of a write: a small body. */
const SMALL_BODY = { bodyLimit: 16_384 };

/** The shopper's account services, with their dependencies already given. */
export interface AccountServices {
  readonly sendCustomerSignInCode: WithoutDependencies<typeof sendCustomerSignInCode>;
  readonly confirmCustomerSignIn: WithoutDependencies<typeof confirmCustomerSignIn>;
  readonly readCustomerSession: WithoutDependencies<typeof readCustomerSession>;
  readonly revokeCustomerSession: WithoutDependencies<typeof revokeCustomerSession>;
  readonly readOwnCustomer: WithoutDependencies<typeof readOwnCustomer>;
  readonly saveOwnCustomerDetails: WithoutDependencies<typeof saveOwnCustomerDetails>;
  readonly saveOwnCustomerAddress: WithoutDependencies<typeof saveOwnCustomerAddress>;
  readonly deleteOwnCustomerAddress: WithoutDependencies<typeof deleteOwnCustomerAddress>;
  readonly listCustomerOrders: WithoutDependencies<typeof listCustomerOrders>;
  readonly readCustomerOrder: WithoutDependencies<typeof readCustomerOrder>;
  readonly requestCustomerOrderReturn: WithoutDependencies<typeof requestCustomerOrderReturn>;
}

/** A code to send. */
const CODE_BODY = z.object({ contact: z.string().max(200), locale: z.enum(['ar', 'en']) });

/** A code to sign in with. */
const SIGN_IN_BODY = z.object({
  contact: z.string().max(200),
  code: z.string().max(20),
  remember: z.boolean().default(false),
});

/** The shopper's own details. */
const DETAILS_BODY = z.object({
  firstName: z.string().max(200),
  lastName: z.string().max(200).nullish(),
  locale: z.enum(['ar', 'en']).nullish(),
  marketingConsent: z.boolean().nullish(),
});

/** A short optional text of the address form. */
const ADDRESS_TEXT = z.string().max(500).nullish();

/** An address, as the account's form sends it (the service checks each field). */
const ADDRESS_BODY = z.object({
  label: z.string().max(100).nullish(),
  isDefault: z.boolean().nullish(),
  address: z.object({
    firstName: z.string().max(200),
    lastName: z.string().max(200),
    company: ADDRESS_TEXT,
    address1: z.string().max(200),
    address2: ADDRESS_TEXT,
    city: z.string().max(200),
    region: ADDRESS_TEXT,
    postalCode: ADDRESS_TEXT,
    country: z.string().max(2),
    phone: ADDRESS_TEXT,
  }),
});

/** A page of orders. */
const PAGE_QUERY = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1) });

/** A return to ask for. */
const RETURN_BODY = z.object({
  lines: z
    .array(z.object({ orderLineId: z.string().max(64), quantity: z.number().int() }))
    .max(100),
  reason: z.string().max(1000),
  note: z.string().max(2000).nullish(),
});

/** An account request's path parameters. */
interface AccountRequest extends CheckoutRequest {
  Params: { storeId: string; addressId?: string; number?: string };
}

/**
 * Reads the session's token from its header (the account's routes, and an order placed by a
 * signed-in shopper).
 *
 * @param request - The request.
 * @returns The token, or `''` (which opens no session).
 */
export function readCustomerTokenHeader(request: FastifyRequest): string {
  const header = request.headers['x-customer-token'];
  return typeof header === 'string' && header.length <= 100 ? header : '';
}

/**
 * Reads the customer of the request's session, or answers 401 `signed_out`.
 *
 * @param request - The request.
 * @param reply - The reply, for the refusal.
 * @param account - The account's services.
 * @returns The customer's id, or `null` once refused.
 */
async function requireSessionCustomer(
  request: FastifyRequest<AccountRequest>,
  reply: FastifyReply,
  account: AccountServices,
): Promise<string | null> {
  const customerId = await account.readCustomerSession(
    request.params.storeId,
    readCustomerTokenHeader(request),
  );
  if (customerId) return customerId;
  await reply.code(401).send({ error: { code: 'signed_out' } });
  return null;
}

/**
 * Reads an order's number from the path.
 *
 * @param request - The request.
 * @returns The number (0, which is no order, when it is not one).
 */
function readOrderNumber(request: FastifyRequest<AccountRequest>): number {
  const number = Number(request.params.number);
  return Number.isSafeInteger(number) ? number : 0;
}

/**
 * Registers the shopper's account routes in the checkout's scope (its token check, limits,
 * error statuses and `no-store` apply): send a code, sign in and out, read and save the
 * shopper, their addresses, their orders, one order, and a return request.
 *
 * @param scope - The checkout's scope.
 * @param account - The account's services.
 * @param consume - The limiter.
 * @returns Nothing.
 * @see registerCheckoutRoutes - the group it belongs to.
 */
export function registerAccountRoutes(
  scope: FastifyInstance,
  account: AccountServices,
  consume: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>,
): void {
  scope.post<AccountRequest>(
    '/stores/:storeId/account/code',
    SMALL_BODY,
    async (request, reply) => {
      if (!(await checkCheckoutLimit(request, reply, consume, 'sign-in-send', SIGN_IN_SENDS))) {
        return reply;
      }
      const body = await readCheckoutInput(CODE_BODY, request.body, reply);
      if (!body) return reply;
      return reply.send(await account.sendCustomerSignInCode(request.params.storeId, body));
    },
  );
  scope.post<AccountRequest>(
    '/stores/:storeId/account/session',
    SMALL_BODY,
    async (request, reply) => {
      if (!(await checkCheckoutLimit(request, reply, consume, 'sign-in-try', SIGN_IN_TRIES))) {
        return reply;
      }
      const body = await readCheckoutInput(SIGN_IN_BODY, request.body, reply);
      if (!body) return reply;
      return reply
        .code(201)
        .send(await account.confirmCustomerSignIn(request.params.storeId, body));
    },
  );
  scope.delete<AccountRequest>('/stores/:storeId/account/session', async (request, reply) => {
    await account.revokeCustomerSession(request.params.storeId, readCustomerTokenHeader(request));
    return reply.code(204).send();
  });
  scope.get<AccountRequest>('/stores/:storeId/account', async (request, reply) =>
    reply.send(
      await account.readOwnCustomer(request.params.storeId, readCustomerTokenHeader(request)),
    ),
  );
  scope.put<AccountRequest>('/stores/:storeId/account', SMALL_BODY, async (request, reply) => {
    const body = await readCheckoutInput(DETAILS_BODY, request.body, reply);
    if (!body) return reply;
    return reply.send(
      await account.saveOwnCustomerDetails(
        request.params.storeId,
        readCustomerTokenHeader(request),
        body,
      ),
    );
  });
  scope.post<AccountRequest>(
    '/stores/:storeId/account/addresses',
    SMALL_BODY,
    async (request, reply) => {
      const body = await readCheckoutInput(ADDRESS_BODY, request.body, reply);
      if (!body) return reply;
      return reply.send(
        await account.saveOwnCustomerAddress(
          request.params.storeId,
          readCustomerTokenHeader(request),
          null,
          body,
        ),
      );
    },
  );
  scope.put<AccountRequest>(
    '/stores/:storeId/account/addresses/:addressId',
    SMALL_BODY,
    async (request, reply) => {
      const body = await readCheckoutInput(ADDRESS_BODY, request.body, reply);
      if (!body) return reply;
      return reply.send(
        await account.saveOwnCustomerAddress(
          request.params.storeId,
          readCustomerTokenHeader(request),
          request.params.addressId ?? '',
          body,
        ),
      );
    },
  );
  scope.delete<AccountRequest>(
    '/stores/:storeId/account/addresses/:addressId',
    async (request, reply) =>
      reply.send(
        await account.deleteOwnCustomerAddress(
          request.params.storeId,
          readCustomerTokenHeader(request),
          request.params.addressId ?? '',
        ),
      ),
  );
  scope.get<AccountRequest>('/stores/:storeId/account/orders', async (request, reply) => {
    const query = await readCheckoutInput(PAGE_QUERY, request.query, reply);
    if (!query) return reply;
    const customerId = await requireSessionCustomer(request, reply, account);
    if (!customerId) return reply;
    return reply.send(
      await account.listCustomerOrders(request.params.storeId, customerId, query.page),
    );
  });
  scope.get<AccountRequest>('/stores/:storeId/account/orders/:number', async (request, reply) => {
    const customerId = await requireSessionCustomer(request, reply, account);
    if (!customerId) return reply;
    return reply.send(
      await account.readCustomerOrder(request.params.storeId, customerId, readOrderNumber(request)),
    );
  });
  scope.post<AccountRequest>(
    '/stores/:storeId/account/orders/:number/returns',
    SMALL_BODY,
    async (request, reply) => {
      if (!(await checkCheckoutLimit(request, reply, consume, 'return-request', RETURN_REQUESTS))) {
        return reply;
      }
      const body = await readCheckoutInput(RETURN_BODY, request.body, reply);
      if (!body) return reply;
      const customerId = await requireSessionCustomer(request, reply, account);
      if (!customerId) return reply;
      return reply
        .code(201)
        .send(
          await account.requestCustomerOrderReturn(
            request.params.storeId,
            customerId,
            readOrderNumber(request),
            body,
          ),
        );
    },
  );
}
