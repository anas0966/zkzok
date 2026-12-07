/**
 * Identity routes: `/auth/*` handed to Better Auth (ADR-0012), only those listed in
 * `IDENTITY_HTTP_ROUTES`, with the client address set by the server and a per-email limit.
 * @module api
 */
import { createHash } from 'node:crypto';
import {
  CLIENT_IP_HEADER,
  IDENTITY_BASE_PATH,
  IDENTITY_HTTP_ROUTES,
  type IdentityAuth,
} from '@zkzok/core/identity';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Routes whose body names an email worth limiting per address, not only per client. */
const EMAIL_LIMITED_PATHS = new Set<string>([
  '/sign-up/email',
  '/sign-in/email',
  '/email-otp/send-verification-otp',
  '/email-otp/verify-email',
  '/request-password-reset',
]);

/** Per email and route: 10 requests per 10 minutes. */
const EMAIL_RULE: RateLimitRule = { window: 600, max: 10 };

/** What `registerAuthRoutes` needs. */
export interface AuthRoutesDependencies {
  /** The identity service. */
  readonly auth: IdentityAuth;
  /** Public origin of the admin; Better Auth sees requests as addressed to it. */
  readonly appUrl: string;
  /** The shared rate-limit counter. */
  readonly consumeRateLimit: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>;
}

/**
 * Builds the Web `Request` Better Auth reads, from a Fastify request. The client address
 * comes from the connection (or the trusted proxy), never from a client-sent header.
 *
 * @param request - The Fastify request, body already parsed.
 * @param appUrl - Origin the request is addressed to.
 * @returns The Web request.
 */
function toWebRequest(request: FastifyRequest, appUrl: string): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || name === CLIENT_IP_HEADER) continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  headers.set(CLIENT_IP_HEADER, request.ip);
  const hasBody = request.method !== 'GET' && request.body !== undefined;
  return new Request(new URL(request.url, appUrl), {
    method: request.method,
    headers,
    ...(hasBody ? { body: JSON.stringify(request.body) } : {}),
  });
}

/**
 * Copies Better Auth's response onto the Fastify reply, every `Set-Cookie` kept separate.
 *
 * @param response - Better Auth's response.
 * @param reply - The Fastify reply.
 * @returns The reply, sent.
 */
async function sendWebResponse(response: Response, reply: FastifyReply): Promise<FastifyReply> {
  void reply.code(response.status);
  response.headers.forEach((value, name) => {
    if (name !== 'set-cookie' && name !== 'content-length') void reply.header(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) void reply.header('set-cookie', cookies);
  return reply.send(await response.text());
}

/**
 * Hashes an email for use in a rate-limit key, so addresses never sit in Valkey in clear.
 *
 * @param email - The address from the request body.
 * @returns A hex SHA-256 of the trimmed, lower-cased address.
 */
function hashEmailForKey(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

/**
 * Registers the identity routes under `/auth`. Unlisted Better Auth endpoints answer 404.
 * Over the per-email limit: 429 `rate_limited` with `Retry-After`. Counter unreachable:
 * 503 `unavailable` (fail closed).
 *
 * @param app - The Fastify instance.
 * @param dependencies - Identity service, admin origin and rate-limit counter.
 * @returns Nothing; routes are added to `app`.
 * @see createIdentityAuth - the service behind the routes.
 * @see consumeRateLimit - the counter.
 */
export function registerAuthRoutes(
  app: FastifyInstance,
  { auth, appUrl, consumeRateLimit }: AuthRoutesDependencies,
): void {
  for (const route of IDENTITY_HTTP_ROUTES) {
    app.route({
      method: route.method,
      url: `${IDENTITY_BASE_PATH}${route.path}`,
      preHandler: async (request, reply) => {
        if (!EMAIL_LIMITED_PATHS.has(route.path)) return;
        const email = (request.body as { email?: unknown } | undefined)?.email;
        if (typeof email !== 'string') return;
        let decision: RateLimitDecision;
        try {
          decision = await consumeRateLimit(
            `email:${route.path}:${hashEmailForKey(email)}`,
            EMAIL_RULE,
          );
        } catch (error) {
          request.log.error({ err: error }, 'rate-limit counter unreachable');
          return reply.code(503).send({ error: { code: 'unavailable' } });
        }
        if (!decision.allowed) {
          return reply
            .code(429)
            .header('retry-after', String(decision.retryAfter ?? EMAIL_RULE.window))
            .send({ error: { code: 'rate_limited' } });
        }
      },
      handler: async (request, reply) => {
        try {
          return await sendWebResponse(await auth.handler(toWebRequest(request, appUrl)), reply);
        } catch (error) {
          request.log.error({ err: error }, 'identity request failed');
          return reply.code(503).send({ error: { code: 'unavailable' } });
        }
      },
    });
  }
}
