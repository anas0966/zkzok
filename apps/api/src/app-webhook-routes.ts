/**
 * The apps' webhooks (P5-05, P5-06, P5-08): `POST /payments/v1/webhooks/:appId/:storeId` and
 * `POST /shipping/v1/webhooks/:appId/:storeId`, one address per store and app (registered at
 * the provider when the merchant connects it), open to the providers, trusted only once the
 * store's app checked it. The raw body is kept for that check.
 * @module api
 */
import { PaymentError } from '@zkzok/core/payments';
import { ShippingError } from '@zkzok/core/shipping';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

/** One kind of app's webhook handler. */
export interface AppWebhookDependencies {
  /**
   * Handles one webhook (the module's `handlePaymentWebhook` or `handleShippingWebhook`).
   *
   * @param appId - The app the webhook is for.
   * @param storeId - The store it is for.
   * @param headers - Its headers.
   * @param body - Its raw body.
   * @returns What was done.
   */
  readonly handleWebhook: (
    appId: string,
    storeId: string,
    headers: Headers,
    body: string,
  ) => Promise<string>;
}

/** The webhooks of each kind of app the API serves. */
export interface AppWebhookRoutesDependencies {
  readonly payments?: AppWebhookDependencies | undefined;
  readonly shipping?: AppWebhookDependencies | undefined;
}

/** The largest webhook body taken (providers send small JSON). */
const WEBHOOK_BODY_LIMIT_BYTES = 64 * 1024;

/** The app and store named in the address. */
const WEBHOOK_PARAMS = z.object({
  appId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/u),
  storeId: z.uuid(),
});

/**
 * Reads a module's refusal of a webhook as the answer it gets.
 *
 * @param error - What the handler threw.
 * @returns `400` for a signature that does not hold, `404` for an app the store has not
 *   connected, or `null` for a failure (500, so the provider sends it again).
 */
function readWebhookRefusal(error: unknown): 400 | 404 | null {
  if (error instanceof PaymentError || error instanceof ShippingError) {
    if (error.code === 'INVALID_SIGNATURE') return 400;
    if (error.code === 'NOT_FOUND') return 404;
  }
  return null;
}

/**
 * Registers the apps' webhook routes: 200 once handled (or seen before), 400 for a webhook
 * that does not hold, 404 for an app the store has not connected. A failure inside answers
 * 500, so the provider sends it again.
 *
 * @param app - The Fastify instance.
 * @param deps - The handlers of each kind.
 * @returns Nothing; the routes are added to `app`.
 * @see handlePaymentWebhook - payments.
 * @see handleShippingWebhook - shipping.
 */
export function registerAppWebhookRoutes(
  app: FastifyInstance,
  deps: AppWebhookRoutesDependencies,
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
    for (const kind of ['payments', 'shipping'] as const) {
      const handler = deps[kind];
      if (!handler) continue;
      scope.post(`/${kind}/v1/webhooks/:appId/:storeId`, async (request, reply) => {
        const params = WEBHOOK_PARAMS.safeParse(request.params);
        if (!params.success || typeof request.body !== 'string') {
          return reply.code(404).send({ error: { code: 'not_found' } });
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers)) {
          if (typeof value === 'string') headers.set(name, value);
        }
        try {
          const result = await handler.handleWebhook(
            params.data.appId,
            params.data.storeId,
            headers,
            request.body,
          );
          return await reply.send({ received: true, result });
        } catch (error) {
          const refusal = readWebhookRefusal(error);
          if (refusal === 400) {
            return reply.code(400).send({ error: { code: 'invalid_signature' } });
          }
          if (refusal === 404) return reply.code(404).send({ error: { code: 'not_found' } });
          throw error;
        }
      });
    }
    done();
  });
}
