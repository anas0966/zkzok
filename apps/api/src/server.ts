/**
 * Builds the Fastify server: security headers, CORS allow-list, request ids, request
 * language, error handling, health routes and the identity routes (P1-02).
 * @module api
 */
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { parseAcceptLanguage, resolveLocale, type SupportedLocale } from '@zkzok/i18n';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerAuthRoutes, type AuthRoutesDependencies } from './auth-routes.ts';
import { registerCheckoutRoutes, type CheckoutRoutesDependencies } from './checkout-routes.ts';
import type { ApiConfig } from './config.ts';
import { registerGraphqlRoute, type GraphqlRouteDependencies } from './graphql-route.ts';
import {
  registerPaymentSimulatorRoutes,
  type PaymentSimulatorDependencies,
} from './payment-simulator.ts';
import {
  registerShippingSimulatorRoutes,
  type ShippingSimulatorDependencies,
} from './shipping-simulator.ts';
import { registerWhatsappRoutes, type WhatsappRoutesDependencies } from './whatsapp-routes.ts';
import {
  registerBillingSimulatorRoutes,
  type BillingSimulatorRoutesDependencies,
} from './billing-simulator-routes.ts';
import {
  registerAppWebhookRoutes,
  type AppWebhookRoutesDependencies,
} from './app-webhook-routes.ts';
import {
  registerPlatformGraphqlRoute,
  type PlatformGraphqlRouteDependencies,
} from './platform-graphql-route.ts';
import { registerHealthRoutes, type DependencyProbe } from './health.ts';
import { registerSiteRoutes, type SiteRoutesDependencies } from './site-routes.ts';
import {
  registerIdentityCheckRoutes,
  type IdentityCheckRoutesDependencies,
} from './identity-check-routes.ts';
import { REQUEST_LOG_SERIALIZERS } from './request-log.ts';
import {
  registerStorefrontRoutes,
  type StorefrontRoutesDependencies,
} from './storefront-routes.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Language of this request, from `Accept-Language` (Arabic by default, ADR-0005). */
    locale: SupportedLocale;
  }
}

/** Largest accepted request body: 1 MiB. Uploads will use their own routes. */
const BODY_LIMIT_BYTES = 1_048_576;

/** What `buildServer` needs. */
export interface ServerDependencies {
  /** Validated configuration. */
  readonly config: ApiConfig;
  /** Readiness probes by dependency name. */
  readonly probes: Readonly<Record<string, DependencyProbe>>;
  /** Identity routes under `/auth`; omitted in tests that only need health. */
  readonly identity?: AuthRoutesDependencies;
  /** The admin GraphQL API; omitted in tests that only need health. */
  readonly graphql?: GraphqlRouteDependencies;
  /** The payment and shipping apps' webhooks (P5-05, P5-08). */
  readonly appWebhooks?: AppWebhookRoutesDependencies;
  /** The carrier simulator's pages (P5-08); only with `SHIPPING_SIMULATOR`. */
  readonly shippingSimulator?: ShippingSimulatorDependencies;
  /** The payment simulator (P5-05); only with `PAYMENT_SIMULATOR`. */
  readonly paymentSimulator?: PaymentSimulatorDependencies;
  /** Meta's WhatsApp webhook, and locally the simulator's events (P5-10). */
  readonly whatsapp?: WhatsappRoutesDependencies;
  /** The platform admin's GraphQL API (P5-04); only with `PLATFORM_URL`. */
  readonly platformGraphql?: PlatformGraphqlRouteDependencies;
  /** The storefront Worker's internal routes (P3-03); omitted without a token. */
  readonly storefront?: StorefrontRoutesDependencies;
  /** The checkout's routes for the Worker (P4-04, ADR-0027); omitted without a token. */
  readonly checkout?: CheckoutRoutesDependencies;
  /** The identity provider's simulator page (P5-03b); only with `IDENTITY_SIMULATOR`. */
  readonly identityChecks?: IdentityCheckRoutesDependencies;
  /** The billing gateway's simulator page (P5-12); only with `PAYMENT_SIMULATOR`. */
  readonly billingSimulator?: BillingSimulatorRoutesDependencies;
  /** The platform site's public routes (P5-13); omitted in tests that only need health. */
  readonly site?: SiteRoutesDependencies;
  /** Where log lines go; standard output when omitted (tests pass a collector). */
  readonly logStream?: { write: (line: string) => void };
}

/**
 * Creates the API server, ready to `listen` or to test with `inject`.
 * Errors answer `{ error: { code } }`; unexpected ones also carry the request id, and their
 * details only reach the log.
 *
 * @param dependencies - Configuration and readiness probes.
 * @returns The Fastify instance (plugins load on `ready`, `listen` or `inject`).
 * @see registerHealthRoutes - the health endpoints.
 * @see resolveLocale - the request language.
 * @see registerAuthRoutes - the identity routes.
 * @see registerGraphqlRoute - the admin GraphQL API.
 * @see registerPlatformGraphqlRoute - the platform admin's GraphQL API.
 * @see registerAppWebhookRoutes - the payment apps' webhooks.
 * @see registerPaymentSimulatorRoutes - the payment simulator.
 * @see registerStorefrontRoutes - the storefront's internal routes.
 * @see registerCheckoutRoutes - the checkout's routes.
 * @see registerIdentityCheckRoutes - the identity simulator's page.
 * @see registerSiteRoutes - the platform site's public routes.
 * @see sanitizeRequestForLog - what a request log line holds.
 */
export function buildServer({
  config,
  probes,
  identity,
  graphql,
  platformGraphql,
  appWebhooks,
  shippingSimulator,
  paymentSimulator,
  whatsapp,
  storefront,
  checkout,
  identityChecks,
  billingSimulator,
  site,
  logStream,
}: ServerDependencies): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      serializers: REQUEST_LOG_SERIALIZERS,
      ...(logStream ? { stream: logStream } : {}),
    },
    bodyLimit: BODY_LIMIT_BYTES,
    genReqId: () => randomUUID(),
    // The client address (rate limits, sessions) comes from X-Forwarded-For only when the
    // connection is from a listed proxy.
    trustProxy: config.TRUST_PROXY.length > 0 ? config.TRUST_PROXY : false,
  });

  void app.register(helmet);
  void app.register(cors, { origin: config.CORS_ORIGINS, credentials: true });

  app.decorateRequest('locale', 'ar');
  app.addHook('onRequest', (request, reply, done) => {
    request.locale = resolveLocale(parseAcceptLanguage(request.headers['accept-language'] ?? ''));
    void reply.header('x-request-id', request.id).header('content-language', request.locale);
    done();
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'not_found' } }),
  );
  app.setErrorHandler((error: { statusCode?: number; code?: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply
        .code(status)
        .send({ error: { code: (error.code ?? 'bad_request').toLowerCase() } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal_error', requestId: request.id } });
  });

  registerHealthRoutes(app, probes, config.HEALTH_TIMEOUT_MS);
  if (identity) registerAuthRoutes(app, identity);
  if (graphql) registerGraphqlRoute(app, graphql);
  if (platformGraphql) registerPlatformGraphqlRoute(app, platformGraphql);
  if (appWebhooks) registerAppWebhookRoutes(app, appWebhooks);
  if (shippingSimulator && config.SHIPPING_SIMULATOR) {
    registerShippingSimulatorRoutes(app, shippingSimulator);
  }
  if (paymentSimulator && config.PAYMENT_SIMULATOR) {
    registerPaymentSimulatorRoutes(app, paymentSimulator);
  }
  if (whatsapp) registerWhatsappRoutes(app, whatsapp);
  if (storefront) registerStorefrontRoutes(app, storefront);
  if (site) registerSiteRoutes(app, site);
  if (checkout) registerCheckoutRoutes(app, checkout);
  if (identityChecks && config.IDENTITY_SIMULATOR) registerIdentityCheckRoutes(app, identityChecks);
  if (billingSimulator && config.PAYMENT_SIMULATOR) {
    registerBillingSimulatorRoutes(app, billingSimulator);
  }
  return app;
}
