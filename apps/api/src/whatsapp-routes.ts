/**
 * Meta's WhatsApp webhook address (P5-10, ADR-0033): one for the platform's Meta app.
 * `GET` answers Meta's setup check with the verify token; `POST` checks the signature
 * (`X-Hub-Signature-256`, the app's secret) over the body as sent, before reading it. While
 * WhatsApp is local, `POST /whatsapp-simulator/events` (with the verify token as a bearer)
 * makes the simulator report template reviews and message statuses through the same address.
 * `GET /messaging/v1/whatsapp/signup` is the window the admin opens to connect a number: Meta's
 * Embedded Signup under its own policy, or the simulator's stand-in (part 2).
 * @module api
 */
import { timingSafeEqual } from 'node:crypto';
import {
  buildSimulatedWhatsappWebhook,
  handleWhatsappWebhook,
  META_SIGNATURE_HEADER,
  readMetaWebhookChallenge,
  renderWhatsappSignupPage,
  signMetaWebhookBody,
  verifyMetaWebhookSignature,
  type WhatsappSetup,
} from '@zkzok/core/notifications';
import type { DatabaseClient } from '@zkzok/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/** The webhook's address, as set on the Meta app. */
export const WHATSAPP_WEBHOOK_PATH = '/messaging/v1/webhooks/whatsapp';

/** The connect window's address (under the API, so on the admin's origin through `/api`). */
export const WHATSAPP_SIGNUP_PATH = '/messaging/v1/whatsapp/signup';

/** What the routes need. */
export interface WhatsappRoutesDependencies {
  readonly database: DatabaseClient;
  /** The Meta app's secret, which signs every event. */
  readonly appSecret: string;
  /** The token Meta's setup check sends. */
  readonly verifyToken: string;
  /** The simulator's events route, only while WhatsApp is local. */
  readonly simulator: boolean;
  /** Embedded Signup's public values (or the simulator's), `null` without a Meta app. */
  readonly signup: WhatsappSetup['signup'];
  /** Graph's version, for Meta's SDK. */
  readonly apiVersion: string;
}

/** The connect window's query: the admin's random state, and its language. */
const SIGNUP_QUERY = z.object({
  state: z.string().regex(/^[\w-]{16,64}$/u),
  lang: z.enum(['ar', 'en']).optional(),
});

/** Meta's events can be large (many statuses); more is refused. */
const WEBHOOK_BODY_LIMIT_BYTES = 256 * 1024;

/** What the simulator may be asked to report. */
const SIMULATED_EVENTS = z.object({
  account: z.string().regex(/^\d{1,30}$/u),
  templates: z.enum(['APPROVED', 'REJECTED', 'PAUSED', 'DISABLED']).optional(),
  statuses: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        status: z.enum(['sent', 'delivered', 'read', 'failed']),
      }),
    )
    .max(100)
    .optional(),
});

/**
 * Checks the simulator's bearer token in constant time.
 *
 * @param header - The `authorization` header.
 * @param token - The verify token.
 * @returns True when they match.
 */
function hasSimulatorToken(header: string | undefined, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const given = Buffer.from(header ?? '');
  return token !== '' && expected.length === given.length && timingSafeEqual(expected, given);
}

/**
 * Registers the WhatsApp webhook (and, locally, the simulator's events).
 *
 * @param app - The server.
 * @param deps - Database, the Meta app's secret and verify token, and whether to simulate.
 * @returns Nothing.
 * @see handleWhatsappWebhook - what an event changes.
 */
export function registerWhatsappRoutes(
  app: FastifyInstance,
  deps: WhatsappRoutesDependencies,
): void {
  void app.register((scope, _options, done) => {
    // The signature covers the body as sent: it is read as text, never re-serialised.
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: WEBHOOK_BODY_LIMIT_BYTES },
      (_request, text, parsed) => {
        parsed(null, text);
      },
    );
    scope.get(WHATSAPP_WEBHOOK_PATH, async (request, reply) => {
      const challenge = readMetaWebhookChallenge(
        deps.verifyToken,
        request.query as Record<string, unknown>,
      );
      if (challenge === null) return reply.code(403).send({ error: { code: 'forbidden' } });
      return reply.type('text/plain').send(challenge);
    });
    scope.get(WHATSAPP_SIGNUP_PATH, async (request, reply) => {
      const query = SIGNUP_QUERY.safeParse(request.query);
      if (!deps.signup) return reply.code(404).send({ error: { code: 'not_found' } });
      if (!query.success) return reply.code(400).send({ error: { code: 'invalid_request' } });
      const page = renderWhatsappSignupPage({
        signup: deps.signup,
        apiVersion: deps.apiVersion,
        state: query.data.state,
        locale: query.data.lang ?? request.locale,
      });
      return reply
        .header('content-security-policy', page.contentSecurityPolicy)
        .header('cross-origin-opener-policy', page.crossOriginOpenerPolicy)
        .header('cache-control', 'no-store')
        .type('text/html; charset=utf-8')
        .send(page.html);
    });
    scope.post(WHATSAPP_WEBHOOK_PATH, async (request, reply) => {
      const signature = request.headers[META_SIGNATURE_HEADER];
      if (
        typeof request.body !== 'string' ||
        !verifyMetaWebhookSignature(
          deps.appSecret,
          typeof signature === 'string' ? signature : null,
          request.body,
        )
      ) {
        return reply.code(400).send({ error: { code: 'invalid_signature' } });
      }
      const result = await handleWhatsappWebhook(deps.database, request.body);
      return reply.send({ received: true, ...result });
    });
    if (deps.simulator) {
      scope.post('/whatsapp-simulator/events', async (request, reply) => {
        if (!hasSimulatorToken(request.headers.authorization, deps.verifyToken)) {
          return reply.code(401).send({ error: { code: 'unauthorized' } });
        }
        let input: unknown;
        try {
          input = JSON.parse(typeof request.body === 'string' ? request.body : '');
        } catch {
          input = null;
        }
        const events = SIMULATED_EVENTS.safeParse(input);
        if (!events.success) return reply.code(400).send({ error: { code: 'invalid_event' } });
        const body = await buildSimulatedWhatsappWebhook(deps.database, events.data);
        // Through the platform's own address, signed as Meta signs.
        const delivered = await app.inject({
          method: 'POST',
          url: WHATSAPP_WEBHOOK_PATH,
          headers: {
            'content-type': 'application/json',
            [META_SIGNATURE_HEADER]: signMetaWebhookBody(deps.appSecret, body),
          },
          payload: body,
        });
        return reply.code(delivered.statusCode).send(delivered.json());
      });
    }
    done();
  });
}
