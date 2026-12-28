/**
 * The API's shipping wiring (P5-08): each shipping app's connector (the in-process simulator
 * while `SHIPPING_SIMULATOR` is on; none until the adapters of P5-09 otherwise), the carrier
 * services' dependencies the checkout and the fulfilment use, the carriers' webhook (its
 * events applied to the orders), and the simulator's pages.
 * @module api
 */
import { WEBHOOK_SIGNATURE_HEADER } from '@zkzok/app-sdk/connections';
import type { FieldCipher } from '@zkzok/core/field-cipher';
import { applyShipmentRemittance, applyShipmentTracking } from '@zkzok/core/orders';
import {
  createShippingSimulatorKeys,
  createSimulatedShippingRegistry,
  handleShippingWebhook,
  type ShippingCarrierDependencies,
} from '@zkzok/core/shipping';
import type { DatabaseClient } from '@zkzok/db';
import type { AppWebhookDependencies } from './app-webhook-routes.ts';
import type { ApiConfig } from './config.ts';
import type { ShippingSimulatorDependencies } from './shipping-simulator.ts';

/**
 * Builds the carrier services' dependencies, the carriers' webhook and, with
 * `SHIPPING_SIMULATOR`, the simulator's pages.
 *
 * @param config - The API's settings.
 * @param database - The database client.
 * @param cipher - Opens the merchants' keys.
 * @returns The dependencies, the webhook handler and the simulator's.
 * @see createSimulatedShippingRegistry - the carriers it plays.
 */
export function createApiShippingSetup(
  config: ApiConfig,
  database: DatabaseClient,
  cipher: FieldCipher,
): {
  readonly shipping: ShippingCarrierDependencies;
  readonly webhook: AppWebhookDependencies;
  readonly simulator: ShippingSimulatorDependencies | null;
} {
  const keys = createShippingSimulatorKeys(config.AUTH_SECRET);
  const findCarrierConnector = config.SHIPPING_SIMULATOR
    ? createSimulatedShippingRegistry({
        publicUrl: config.SHIPPING_SIMULATOR_URL,
        webhookSecret: keys.webhookSecret,
      })
    : () => null;
  const shipping: ShippingCarrierDependencies = {
    database,
    cipher,
    carriers: findCarrierConnector,
    webhookBaseUrl: config.PAYMENT_WEBHOOK_ORIGIN,
  };
  const webhook: AppWebhookDependencies = {
    handleWebhook: (appId, storeId, headers, body) =>
      handleShippingWebhook(
        {
          ...shipping,
          applyTracking: async (store, update) => {
            await applyShipmentTracking(database, store, update);
          },
          applyRemittance: async (store, remittance) => {
            await applyShipmentRemittance(database, store, remittance);
          },
        },
        appId,
        storeId,
        headers,
        body,
      ),
  };
  if (!config.SHIPPING_SIMULATOR) return { shipping, webhook, simulator: null };
  const self = `http://${config.API_HOST}:${String(config.API_PORT)}`;
  return {
    shipping,
    webhook,
    simulator: {
      ...keys,
      deliverWebhook: async (appId, storeId, body, signature) => {
        const response = await fetch(
          `${self}/shipping/v1/webhooks/${appId}/${encodeURIComponent(storeId)}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json', [WEBHOOK_SIGNATURE_HEADER]: signature },
            body,
          },
        ).catch(() => null);
        return response?.status ?? 0;
      },
    },
  };
}
