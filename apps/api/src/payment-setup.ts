/**
 * The API's payment wiring (P5-05, ADR-0030): each payment app's provider (the simulator
 * while `PAYMENT_SIMULATOR` is on, none otherwise until P5-06), and the simulator's storage
 * in Valkey and its webhooks to this API.
 * @module api
 */
import { WEBHOOK_SIGNATURE_HEADER } from '@zkzok/app-sdk/payments';
import {
  createPaymentSimulatorKeys,
  createSimulatedPaymentRegistry,
  type PaymentDependencies,
} from '@zkzok/core/payments';
import type { DatabaseClient } from '@zkzok/db';
import type { Valkey } from 'iovalkey';
import type { ApiConfig } from './config.ts';
import type { PaymentSimulatorDependencies } from './payment-simulator.ts';
import { ensureValkeyConnected } from './valkey.ts';

/** How long the simulator keeps a payment (30 days). */
const SIMULATOR_TTL_SECONDS = 30 * 24 * 3600;

/** How many times a simulated webhook is sent before giving up. */
const WEBHOOK_TRIES = 3;

/**
 * Builds the payments' dependencies and, with `PAYMENT_SIMULATOR`, the simulator's.
 *
 * @param config - The API's settings.
 * @param database - The database client.
 * @param valkey - The shared Valkey client.
 * @returns The payments' dependencies, and the simulator's when it is served.
 * @see createSimulatedPaymentRegistry - the providers it plays.
 */
export function createApiPaymentSetup(
  config: ApiConfig,
  database: DatabaseClient,
  valkey: Valkey,
): {
  readonly payments: PaymentDependencies;
  readonly simulator: PaymentSimulatorDependencies | null;
} {
  if (!config.PAYMENT_SIMULATOR)
    return { payments: { database, providers: () => null }, simulator: null };
  const self = `http://${config.API_HOST}:${String(config.API_PORT)}`;
  const keys = createPaymentSimulatorKeys(config.AUTH_SECRET);
  const resolvePaymentApp = createSimulatedPaymentRegistry({
    apiUrl: `${self}/payment-simulator`,
    publicUrl: config.PAYMENT_SIMULATOR_URL,
    ...keys,
  });
  const simulator: PaymentSimulatorDependencies = {
    ...keys,
    store: {
      read: async (key) => {
        await ensureValkeyConnected(valkey);
        return valkey.get(`payment-simulator:${key}`);
      },
      write: async (key, value) => {
        await ensureValkeyConnected(valkey);
        await valkey.set(`payment-simulator:${key}`, value, 'EX', SIMULATOR_TTL_SECONDS);
      },
    },
    deliverWebhook: async (account, body, signature) => {
      for (let attempt = 1; attempt <= WEBHOOK_TRIES; attempt += 1) {
        const response = await fetch(`${self}/payments/v1/webhooks/${account}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [WEBHOOK_SIGNATURE_HEADER]: signature },
          body,
        }).catch(() => null);
        if (response?.ok) return;
        await new Promise((resolve) => setTimeout(resolve, attempt * 200));
      }
    },
  };
  return { payments: { database, providers: resolvePaymentApp }, simulator };
}
