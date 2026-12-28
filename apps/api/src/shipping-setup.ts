/**
 * The API's shipping wiring (P5-08): each shipping app's connector (the in-process simulator
 * while `SHIPPING_SIMULATOR` is on; none until the adapters of P5-09 otherwise), and the
 * carrier services' dependencies the checkout's live rates use.
 * @module api
 */
import type { FieldCipher } from '@zkzok/core/field-cipher';
import {
  createShippingSimulatorSecret,
  createSimulatedShippingRegistry,
  type ShippingCarrierDependencies,
} from '@zkzok/core/shipping';
import type { DatabaseClient } from '@zkzok/db';
import type { ApiConfig } from './config.ts';

/**
 * Builds the carrier services' dependencies.
 *
 * @param config - The API's settings.
 * @param database - The database client.
 * @param cipher - Opens the merchants' keys.
 * @returns The dependencies.
 * @see createSimulatedShippingRegistry - the carriers it plays.
 */
export function createApiShippingSetup(
  config: ApiConfig,
  database: DatabaseClient,
  cipher: FieldCipher,
): ShippingCarrierDependencies {
  const findCarrierConnector = config.SHIPPING_SIMULATOR
    ? createSimulatedShippingRegistry({
        publicUrl: config.SHIPPING_SIMULATOR_URL,
        webhookSecret: createShippingSimulatorSecret(config.AUTH_SECRET),
      })
    : () => null;
  return {
    database,
    cipher,
    carriers: findCarrierConnector,
    webhookBaseUrl: config.PAYMENT_WEBHOOK_ORIGIN,
  };
}
