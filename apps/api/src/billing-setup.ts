/**
 * The API's billing wiring (P5-12, ADR-0035): the platform's Stripe account when its key is
 * set, else the simulator while PAYMENT_SIMULATOR is on, else nothing (cards are neither saved
 * nor charged); and the gateway's webhook, which settles a charge that waited for the bank.
 * @module api
 */
import {
  createSimulatedBillingGateway,
  recordBillingNotice,
  syncBillingWebhook,
} from '@zkzok/core/billing';
import type { GraphqlContext } from '@zkzok/core/graphql';
import type { DatabaseClient } from '@zkzok/db';
import { createStripeBillingGateway } from '@zkzok/payment-apps';
import type { BillingWebhookDependencies } from './app-webhook-routes.ts';
import type { BillingSimulatorRoutesDependencies } from './billing-simulator-routes.ts';
import type { ApiConfig } from './config.ts';

/**
 * Builds the billing gateway the admin's GraphQL uses, and its webhook.
 *
 * @param config - The API's settings.
 * @param database - The database client.
 * @returns The gateway with where notices go, the webhook, and the simulator's page while it
 *   plays the gateway; all absent without a gateway.
 * @see createStripeBillingGateway - Stripe.
 * @see createSimulatedBillingGateway - the simulator.
 * @see syncBillingWebhook - the webhook's work.
 */
export function createApiBillingSetup(
  config: ApiConfig,
  database: DatabaseClient,
): {
  readonly billing?: NonNullable<GraphqlContext['billing']>;
  readonly webhook?: BillingWebhookDependencies;
  readonly simulator?: BillingSimulatorRoutesDependencies;
} {
  // The owner's notices go to the outbox with each change; the worker emails them.
  const notify = recordBillingNotice;
  // The simulator's page is served by this API behind the admin's `/api`.
  const simulated = config.PAYMENT_SIMULATOR
    ? createSimulatedBillingGateway({
        secret: config.AUTH_SECRET,
        pageUrl: `${config.APP_URL}/api/billing-simulator`,
      })
    : null;
  const gateway = config.STRIPE_BILLING_SECRET_KEY
    ? createStripeBillingGateway({
        secretKey: config.STRIPE_BILLING_SECRET_KEY,
        webhookSecret: config.STRIPE_BILLING_WEBHOOK_SECRET ?? null,
      })
    : simulated;
  if (!gateway) return {};
  return {
    ...(simulated && gateway === simulated
      ? { simulator: { database, gateway: simulated, notify, appUrl: config.APP_URL } }
      : {}),
    billing: { gateway, notify },
    webhook: {
      gatewayId: gateway.id,
      handleWebhook: (headers, body) =>
        syncBillingWebhook(database, gateway, headers, body, notify),
    },
  };
}
