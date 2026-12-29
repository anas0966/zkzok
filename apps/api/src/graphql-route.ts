/**
 * The admin GraphQL API on `/graphql` (ADR-0013): GraphQL Yoga over the core schema, the
 * session from the cookie, query limits, and CSRF guards (POST with JSON only, trusted
 * origins only).
 * @module api
 */
import type { IdentityAuth } from '@zkzok/core/identity';
import type { Mailer } from '@zkzok/core/mail';
import {
  QUERY_LIMITS,
  createGraphqlSchema,
  createQueryLimitRules,
  type GraphqlContext,
} from '@zkzok/core/graphql';
import { createAccessEvaluator } from '@zkzok/core/permissions';
import type { DatabaseClient } from '@zkzok/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { parse, type ParseOptions, type Source } from 'graphql';
import { createYoga, type Plugin } from 'graphql-yoga';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Where the API answers GraphQL. */
const GRAPHQL_PATH = '/graphql';

/** What `registerGraphqlRoute` needs. */
export interface GraphqlRouteDependencies {
  /** Reads who is signed in from the request cookies. */
  readonly readSession: IdentityAuth['readSession'];
  /** Database client (app role). */
  readonly database: DatabaseClient;
  /** Root domain of store addresses. */
  readonly storefrontDomain: string;
  /** A store's storefront address from its subdomain (P3-06a). */
  readonly buildStorefrontUrl: (subdomain: string) => string;
  /** The key theme previews are signed with (ADR-0022). */
  readonly themePreviewKey: Buffer;
  /** Stores' own domains: DNS, the SSL provider and the routing targets (P3-08a). */
  readonly domains: GraphqlContext['domains'];
  /** Seals field values such as a store's IBAN (P4-03b). */
  readonly cipher: GraphqlContext['cipher'];
  /** The payment apps' connectors and the stores' webhook origin (P5-06). */
  readonly paymentApps: GraphqlContext['paymentApps'];
  /** The shipping apps' connectors (P5-08). */
  readonly shippingApps: GraphqlContext['shippingApps'];
  /** The messaging apps (P5-10): the stores' own WhatsApp numbers. */
  readonly messagingApps: GraphqlContext['messagingApps'];
  /** The product search engine (P5-11); without it the database searches. */
  readonly productSearch?: GraphqlContext['productSearch'];
  /** Subscriptions' gateway and notices (P5-12); without it, cards are not saved or charged. */
  readonly billing?: GraphqlContext['billing'];
  /** Origins allowed to call (the admin). */
  readonly trustedOrigins: readonly string[];
  /** The shared rate-limit counter. */
  readonly consumeRateLimit: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
  /** Sends emails the API triggers (team invitations). */
  readonly mailer: Mailer;
  /** Public origin of the admin, for links in emails. */
  readonly appUrl: string;
  /** Object storage and image links for product media (P2-04). */
  readonly media: GraphqlContext['media'];
  /** Starts and cancels background workflows (Temporal, P2-09). */
  readonly jobs: GraphqlContext['jobs'];
  /** Checks business owners' identity (P5-03). */
  readonly identity: GraphqlContext['identity'];
}

/**
 * A Yoga plugin applying the query limits: the parser's token cap, then depth, alias and
 * cost rules during validation.
 *
 * @returns The plugin.
 * @see createQueryLimitRules - the rules.
 */
export function useQueryLimits(): Plugin {
  const rules = createQueryLimitRules();
  return {
    onParse({ setParseFn }) {
      setParseFn((source: string | Source, options?: ParseOptions) =>
        parse(source, { ...options, maxLexicalTokens: QUERY_LIMITS.maxTokens }),
      );
    },
    onValidate({ addValidationRule }) {
      for (const validateLimit of rules) addValidationRule(validateLimit);
    },
  };
}

/**
 * Refuses requests a browser could forge from another site: a body that is not JSON (an
 * HTML form) or an `Origin` that is not trusted.
 *
 * @param request - The Fastify request.
 * @param reply - The Fastify reply.
 * @param trustedOrigins - The admin's origins.
 * @returns The reply when refused, otherwise nothing.
 */
export async function refuseForgedRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  trustedOrigins: ReadonlySet<string>,
): Promise<FastifyReply | undefined> {
  const contentType = request.headers['content-type'] ?? '';
  if (!/^application\/(graphql-response\+)?json\b/i.test(contentType)) {
    return reply.code(415).send({ error: { code: 'unsupported_media_type' } });
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !trustedOrigins.has(origin)) {
    return reply.code(403).send({ error: { code: 'forbidden_origin' } });
  }
  return undefined;
}

/**
 * Registers `POST /graphql`. GET is not served: the admin only POSTs, and GET would let
 * another site trigger queries with the person's cookie.
 *
 * @param app - The Fastify instance.
 * @param dependencies - Session reader, database, domain, origins, rate-limit counter, mailer,
 *   media, and the job starter.
 * @returns Nothing; the route is added to `app`.
 * @see createGraphqlSchema - the schema.
 */
export function registerGraphqlRoute(
  app: FastifyInstance,
  {
    readSession,
    database,
    storefrontDomain,
    buildStorefrontUrl,
    themePreviewKey,
    domains,
    cipher,
    paymentApps,
    shippingApps,
    messagingApps,
    productSearch,
    billing,
    trustedOrigins,
    consumeRateLimit,
    mailer,
    appUrl,
    media,
    jobs,
    identity,
  }: GraphqlRouteDependencies,
): void {
  const origins = new Set(trustedOrigins);
  const handleGraphqlRequest = createYoga<
    { req: FastifyRequest; reply: FastifyReply },
    GraphqlContext
  >({
    schema: createGraphqlSchema(),
    graphqlEndpoint: GRAPHQL_PATH,
    graphiql: false,
    landingPage: false,
    cors: false,
    maskedErrors: true,
    logging: false,
    plugins: [useQueryLimits()],
    context: async ({ request, req }): Promise<GraphqlContext> => {
      const viewer = await readSession(request.headers);
      return {
        viewer,
        // A new evaluator per request: a changed role applies from the next request.
        access: viewer ? createAccessEvaluator(database, viewer.userId) : null,
        database,
        storefrontDomain,
        buildStorefrontUrl,
        themePreviewKey,
        domains,
        cipher,
        paymentApps,
        shippingApps,
        messagingApps,
        ...(productSearch ? { productSearch } : {}),
        ...(billing ? { billing } : {}),
        mailer,
        appUrl,
        media,
        jobs,
        identity,
        origin: { ip: req.ip },
        consumeRateLimit: (name, rule) => consumeRateLimit(`graphql:${name}:${req.ip}`, rule),
      };
    },
  });
  registerYogaRoute(app, GRAPHQL_PATH, origins, handleGraphqlRequest);
}

/** A Yoga server over Fastify, as `registerYogaRoute` serves it. */
export interface FastifyYoga {
  handleNodeRequestAndResponse(
    request: FastifyRequest,
    reply: FastifyReply,
    context: { req: FastifyRequest; reply: FastifyReply },
  ): Response | Promise<Response>;
}

/**
 * Serves a Yoga server on `POST path`, behind the forged-request guard.
 *
 * @param app - The Fastify instance.
 * @param path - Where it answers.
 * @param origins - The origins allowed to call.
 * @param yoga - The Yoga server.
 * @returns Nothing; the route is added to `app`.
 * @see refuseForgedRequest - the guard.
 */
export function registerYogaRoute(
  app: FastifyInstance,
  path: string,
  origins: ReadonlySet<string>,
  yoga: FastifyYoga,
): void {
  app.route({
    method: 'POST',
    url: path,
    preHandler: (request, reply) => refuseForgedRequest(request, reply, origins),
    handler: async (request, reply) => {
      const response = await yoga.handleNodeRequestAndResponse(request, reply, {
        req: request,
        reply,
      });
      response.headers.forEach((value, name) => {
        void reply.header(name, value);
      });
      void reply.status(response.status);
      return reply.send(response.body);
    },
  });
}
