/**
 * The storefront's internal routes (P3-03): the Worker reads a store's published data here,
 * with a shared token. GET only, JSON, never cached yet (P3-07 brings the edge cache).
 * @module api
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  OnlineStoreError,
  type findOnlineStoreCollection,
  type findOnlineStoreContentPage,
  type findOnlineStoreProduct,
  type listOnlineStoreCollections,
  type listOnlineStoreProducts,
  type OnlineStoreDependencies,
  type readOnlineStore,
} from '@zkzok/core/online-store';
import { connectInventoryToCatalog } from '@zkzok/core/inventory';
import type { FastifyInstance, FastifyReply } from 'fastify';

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
}

/** What `registerStorefrontRoutes` needs. */
export interface StorefrontRoutesDependencies {
  /** The token the Worker sends (`STOREFRONT_API_TOKEN`). */
  readonly token: string;
  /** The reads. */
  readonly reads: OnlineStoreReads;
}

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
 * product, collections, a collection, a content page (P3-06b). Every request needs the token (401 otherwise, before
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
  { token, reads }: StorefrontRoutesDependencies,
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
      done();
    },
    { prefix: STOREFRONT_PREFIX },
  );
}
