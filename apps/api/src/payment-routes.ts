/**
 * The payment apps' webhooks (P5-05, ADR-0030): `POST /payments/v1/webhooks/:appId`, open to
 * the providers, trusted only once the app's provider checked the signature and time. The raw
 * body is kept for that check.
 * @module api
 */
import { PaymentError } from '@zkzok/core/payments';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/** What `registerPaymentWebhookRoutes` needs. */
export interface PaymentWebhookDependencies {
  /**
   * Handles one webhook (the payments module's `handlePaymentWebhook`).
   *
   * @param appId - The app the webhook is for.
   * @param headers - Its headers.
   * @param body - Its raw body.
   * @returns What was done.
   */
  readonly handleWebhook: (
    appId: string,
    headers: Headers,
    body: string,
  ) => Promise<'handled' | 'duplicate' | 'ignored'>;
}

/** The largest webhook body taken (providers send small JSON). */
const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;

/** The app named in the address. */
const WEBHOOK_PARAMS = z.object({ appId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/u) });

/**
 * Registers `POST /payments/v1/webhooks/:appId`: 200 once handled (or seen before), 400 for a
 * signature that does not hold, 404 for an app with no provider. A failure inside answers 500,
 * so the provider sends it again.
 *
 * @param app - The Fastify instance.
 * @param deps - The webhook handler.
 * @returns Nothing; the route is added to `app`.
 * @see handlePaymentWebhook - the handling.
 */
export function registerPaymentWebhookRoutes(
  app: FastifyInstance,
  { handleWebhook }: PaymentWebhookDependencies,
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
    scope.post('/payments/v1/webhooks/:appId', async (request, reply) => {
      const params = WEBHOOK_PARAMS.safeParse(request.params);
      if (!params.success || typeof request.body !== 'string') {
        return reply.code(404).send({ error: { code: 'not_found' } });
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') headers.set(name, value);
      }
      try {
        const result = await handleWebhook(params.data.appId, headers, request.body);
        return await reply.send({ received: true, result });
      } catch (error) {
        if (error instanceof PaymentError && error.code === 'INVALID_SIGNATURE') {
          return reply.code(400).send({ error: { code: 'invalid_signature' } });
        }
        if (error instanceof PaymentError && error.code === 'NOT_FOUND') {
          return reply.code(404).send({ error: { code: 'not_found' } });
        }
        throw error;
      }
    });
    done();
  });
}
