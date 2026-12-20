/**
 * The storefront's internal routes (P3-03): the Worker reads a store's published data here,
 * with a shared token. GET only, JSON, never cached yet (P3-07 brings the edge cache).
 * @module api
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  OnlineStoreError,
  SITEMAP_KINDS,
  type listSitemapEntries,
  type findOnlineStoreCollection,
  type findOnlineStoreContentPage,
  type requestStoreAccess,
  type resolveStoreRedirect,
  type findOnlineStoreProduct,
  type listOnlineStoreCollections,
  type listOnlineStoreProducts,
  type OnlineStoreDependencies,
  type readOnlineStore,
} from '@zkzok/core/online-store';
import { connectInventoryToCatalog } from '@zkzok/core/inventory';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Where the routes live. */
const STOREFRONT_PREFIX = '/storefront/v1';

/** Drops the first argument (the dependencies) of a read. */
type WithoutDependencies<F> = F extends (
  dependencies: OnlineStoreDependencies,
  ...rest: infer A
) => infer R
  ? (...args: A) => R
  : never;

/** The online store's reads, with their dependencies already given. */
export interface OnlineStoreReads {
  readonly readOnlineStore: WithoutDependencies<typeof readOnlineStore>;
  readonly listOnlineStoreProducts: WithoutDependencies<typeof listOnlineStoreProducts>;
  readonly findOnlineStoreProduct: WithoutDependencies<typeof findOnlineStoreProduct>;
  readonly listOnlineStoreCollections: WithoutDependencies<typeof listOnlineStoreCollections>;
  readonly findOnlineStoreCollection: WithoutDependencies<typeof findOnlineStoreCollection>;
  readonly findOnlineStoreContentPage: WithoutDependencies<typeof findOnlineStoreContentPage>;
  readonly resolveStoreRedirect: WithoutDependencies<typeof resolveStoreRedirect>;
  readonly requestStoreAccess: WithoutDependencies<typeof requestStoreAccess>;
  readonly listSitemapEntries: WithoutDependencies<typeof listSitemapEntries>;
}

/** A sitemap file asked for: its kind, and the products' page. */
const SITEMAP_QUERY = z.object({
  kind: z.enum(SITEMAP_KINDS),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** What `registerStorefrontRoutes` needs. */
export interface StorefrontRoutesDependencies {
  /** The token the Worker sends (`STOREFRONT_API_TOKEN`). */
  readonly token: string;
  /** The reads. */
  readonly reads: OnlineStoreReads;
  /** Counts a password attempt (P3-06d); without it every attempt is refused. */
  readonly consumeRateLimit?: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
}

/** Password attempts per store and visitor address: 10 in 10 minutes. */
const ACCESS_ATTEMPTS: RateLimitRule = { window: 600, max: 10 };

/** A redirect lookup's body. */
const RESOLVE_BODY = z.object({ path: z.string().min(1).max(2048) });

/** A password attempt's body: the password, and the visitor's address for the limit. */
const ACCESS_BODY = z.object({
  password: z.string().min(1).max(100),
  client: z.string().max(64).optional(),
});

/**
 * Tells whether a request's `Authorization` header carries the token. Both sides are hashed
 * first, so the comparison takes the same time whatever the header holds.
 *
 * @param header - The `Authorization` header, if any.
 * @param token - The expected token.
 * @returns Whether it is `Bearer <token>`.
 */
export function isStorefrontTokenValid(header: string | undefined, token: string): boolean {
  const hashText = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hashText(header ?? ''), hashText(`Bearer ${token}`));
}

/**
 * Sends a read's result: 404 when there is none (a store or item that is not public looks
 * like one that does not exist).
 *
 * @param reply - The reply.
 * @param result - What the read returned.
 * @returns The reply.
 */
function sendFound(reply: FastifyReply, result: unknown): FastifyReply {
  return result === null
    ? reply.code(404).send({ error: { code: 'not_found' } })
    : reply.send(result);
}

/** A request's path parameters and query, as strings. */
interface StorefrontRequest {
  Params: { storeId: string; handle?: string };
  Querystring: Record<string, string | undefined>;
}

/**
 * Registers the storefront's internal routes under `/storefront/v1`: the store, products, a
 * product, collections, a collection, a content page (P3-06b); and POST routes for a redirect and a password
 * (P3-06d). Every request needs the token (401 otherwise, before
 * any read); a malformed input answers 400 naming the field.
 *
 * @param app - The Fastify server.
 * @param dependencies - The token and the reads.
 * @returns Nothing; the routes are registered in their own scope.
 * @see isStorefrontTokenValid - the token check.
 * @see connectInventoryToCatalog - stock for the availability filter.
 */
export function registerStorefrontRoutes(
  app: FastifyInstance,
  { token, reads, consumeRateLimit }: StorefrontRoutesDependencies,
): void {
  // Collection filters count stock (P3-05b): inventory provides it to the catalog.
  connectInventoryToCatalog();
  void app.register(
    (scope, _options, done) => {
      scope.addHook('onRequest', async (request, reply) => {
        if (!isStorefrontTokenValid(request.headers.authorization, token)) {
          await reply.code(401).send({ error: { code: 'unauthorized' } });
        }
      });
      scope.addHook('onSend', (_request, reply, payload, next) => {
        void reply.header('cache-control', 'no-store');
        next(null, payload);
      });
      scope.setErrorHandler((error, request, reply) => {
        if (error instanceof OnlineStoreError) {
          return reply.code(400).send({ error: { code: 'validation', field: error.field } });
        }
        request.log.error({ err: error }, 'storefront read failed');
        return reply.code(500).send({ error: { code: 'internal_error', requestId: request.id } });
      });
      scope.get<StorefrontRequest>('/stores/:storeId', async (request, reply) =>
        sendFound(reply, await reads.readOnlineStore(request.params.storeId, request.query)),
      );
      scope.get<StorefrontRequest>('/stores/:storeId/products', async (request, reply) =>
        sendFound(
          reply,
          await reads.listOnlineStoreProducts(request.params.storeId, request.query),
        ),
      );
      scope.get<StorefrontRequest>('/stores/:storeId/products/:handle', async (request, reply) =>
        sendFound(
          reply,
          await reads.findOnlineStoreProduct(
            request.params.storeId,
            request.params.handle ?? '',
            request.query,
          ),
        ),
      );
      scope.get<StorefrontRequest>('/stores/:storeId/collections', async (request, reply) =>
        sendFound(
          reply,
          await reads.listOnlineStoreCollections(request.params.storeId, request.query),
        ),
      );
      scope.get<StorefrontRequest>('/stores/:storeId/collections/:handle', async (request, reply) =>
        sendFound(
          reply,
          await reads.findOnlineStoreCollection(
            request.params.storeId,
            request.params.handle ?? '',
            request.query,
          ),
        ),
      );
      scope.get<StorefrontRequest>('/stores/:storeId/pages/:handle', async (request, reply) =>
        sendFound(
          reply,
          await reads.findOnlineStoreContentPage(
            request.params.storeId,
            request.params.handle ?? '',
            request.query,
          ),
        ),
      );
      // A sitemap file's addresses (P3-09): pages, collections, or a page of products.
      scope.get<StorefrontRequest>('/stores/:storeId/sitemap', async (request, reply) => {
        const query = SITEMAP_QUERY.safeParse(request.query);
        if (!query.success) {
          return reply.code(400).send({ error: { code: 'validation', field: 'kind' } });
        }
        return sendFound(
          reply,
          await reads.listSitemapEntries(request.params.storeId, query.data.kind, query.data.page),
        );
      });
      // A path no page answers (P3-06d): its redirect, if any; the visit is counted.
      scope.post<StorefrontRequest>(
        '/stores/:storeId/redirects/resolve',
        async (request, reply) => {
          const body = RESOLVE_BODY.safeParse(request.body);
          if (!body.success) {
            return reply.code(400).send({ error: { code: 'validation', field: 'path' } });
          }
          return sendFound(
            reply,
            await reads.resolveStoreRedirect(request.params.storeId, body.data.path),
          );
        },
      );
      // A visitor's password for a protected store (P3-06d), a few tries at a time.
      scope.post<StorefrontRequest>('/stores/:storeId/access', async (request, reply) => {
        const body = ACCESS_BODY.safeParse(request.body);
        if (!body.success) {
          return reply.code(400).send({ error: { code: 'validation', field: 'password' } });
        }
        const decision = consumeRateLimit
          ? await consumeRateLimit(
              `storefront-access:${request.params.storeId}:${body.data.client ?? 'unknown'}`,
              ACCESS_ATTEMPTS,
            )
          : { allowed: false, retryAfter: ACCESS_ATTEMPTS.window };
        if (!decision.allowed) {
          return reply
            .code(429)
            .header('retry-after', String(decision.retryAfter ?? ACCESS_ATTEMPTS.window))
            .send({ error: { code: 'rate_limited' } });
        }
        const access = await reads.requestStoreAccess(request.params.storeId, body.data.password);
        return access
          ? reply.send(access)
          : reply.code(403).send({ error: { code: 'wrong_password' } });
      });
      done();
    },
    { prefix: STOREFRONT_PREFIX },
  );
}
