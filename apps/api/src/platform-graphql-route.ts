/**
 * The platform admin's GraphQL API on `/platform/graphql` (P5-04, ADR-0029): its own schema,
 * only a passkey session, only the platform admin's origin, and the same query limits and
 * forged-request guards as the merchants' API.
 * @module api
 */
import type { IdentityAuth } from '@zkzok/core/identity';
import type { MediaStorage } from '@zkzok/core/media';
import { createPlatformGraphqlSchema, type PlatformGraphqlContext } from '@zkzok/core/platform';
import type { DatabaseClient } from '@zkzok/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createYoga } from 'graphql-yoga';
import { registerYogaRoute, useQueryLimits } from './graphql-route.ts';

/** Where the API answers the platform admin. */
export const PLATFORM_GRAPHQL_PATH = '/platform/graphql';

/** What `registerPlatformGraphqlRoute` needs. */
export interface PlatformGraphqlRouteDependencies {
  /** Reads who is signed in, only from a passkey session. */
  readonly readPasskeySession: IdentityAuth['readPasskeySession'];
  /** Database client (app role). */
  readonly database: DatabaseClient;
  /** Opens sealed fields (the review keeps the IBAN masked). */
  readonly cipher: PlatformGraphqlContext['cipher'];
  /** Where the verification documents are kept. */
  readonly storage: MediaStorage;
  /** The platform admin's origin: the only one allowed to call. */
  readonly platformUrl: string;
}

/**
 * Registers `POST /platform/graphql`.
 *
 * @param app - The Fastify instance.
 * @param dependencies - The passkey session reader, the database, the cipher, the storage
 *   and the platform admin's origin.
 * @returns Nothing; the route is added to `app`.
 * @see createPlatformGraphqlSchema - the schema.
 * @see registerYogaRoute - how it is served.
 */
export function registerPlatformGraphqlRoute(
  app: FastifyInstance,
  { readPasskeySession, database, cipher, storage, platformUrl }: PlatformGraphqlRouteDependencies,
): void {
  const handlePlatformRequest = createYoga<
    { req: FastifyRequest; reply: FastifyReply },
    PlatformGraphqlContext
  >({
    schema: createPlatformGraphqlSchema(),
    graphqlEndpoint: PLATFORM_GRAPHQL_PATH,
    graphiql: false,
    landingPage: false,
    cors: false,
    maskedErrors: true,
    logging: false,
    plugins: [useQueryLimits()],
    context: async ({ request }): Promise<PlatformGraphqlContext> => ({
      viewer: await readPasskeySession(request.headers),
      database,
      cipher,
      storage,
    }),
  });
  registerYogaRoute(app, PLATFORM_GRAPHQL_PATH, new Set([platformUrl]), handlePlatformRequest);
}
