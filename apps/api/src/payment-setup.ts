/**
 * The API's payment wiring (P5-05, P5-06): each payment app's connector (the simulator while
 * `PAYMENT_SIMULATOR` is on, the first-party adapters otherwise), the cipher sealing the
 * merchants' keys, and the simulator's storage in Valkey and its webhooks to this API.
 * @module api
 */
import { WEBHOOK_SIGNATURE_HEADER } from '@zkzok/app-sdk/payments';
import {
  createPaymentSimulatorKeys,
  createSimulatedPaymentRegistry,
  type PaymentDependencies,
} from '@zkzok/core/payments';
import type { FieldCipher } from '@zkzok/core/field-cipher';
import type { DatabaseClient } from '@zkzok/db';
import { createFirstPartyPaymentRegistry } from '@zkzok/payment-apps';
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
 * @param cipher - Seals the merchants' keys.
 * @param valkey - The shared Valkey client.
 * @returns The payments' dependencies, and the simulator's when it is served.
 * @see createSimulatedPaymentRegistry - the providers it plays.
 */
export function createApiPaymentSetup(
  config: ApiConfig,
  database: DatabaseClient,
  cipher: FieldCipher,
  valkey: Valkey,
): {
  readonly payments: PaymentDependencies;
  readonly simulator: PaymentSimulatorDependencies | null;
} {
  const base = { database, cipher, webhookBaseUrl: config.PAYMENT_WEBHOOK_ORIGIN };
  if (!config.PAYMENT_SIMULATOR) {
    return { payments: { ...base, apps: createFirstPartyPaymentRegistry() }, simulator: null };
  }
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
    deliverWebhook: async (account, storeId, body, signature) => {
      const url = `${self}/payments/v1/webhooks/${account}/${encodeURIComponent(storeId)}`;
      for (let attempt = 1; attempt <= WEBHOOK_TRIES; attempt += 1) {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [WEBHOOK_SIGNATURE_HEADER]: signature },
          body,
        }).catch(() => null);
        if (response?.ok) return;
        await new Promise((resolve) => setTimeout(resolve, attempt * 200));
      }
    },
  };
  return { payments: { ...base, apps: resolvePaymentApp }, simulator };
}
