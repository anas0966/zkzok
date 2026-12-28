/**
 * The shipping apps' simulator (P5-08): Aramex, SMSA and DHL played in-process until their
 * adapters arrive (P5-09), in development and tests only (`SHIPPING_SIMULATOR`). It answers
 * like a carrier: keys checked by shape and mode, rates from the parcel's weight and whether
 * it crosses a border, a label and tracking number per shipment (once per idempotency key),
 * and signed tracking and remittance webhooks. A key containing `down` makes every call fail,
 * to show the backup price.
 * @module shipping
 */
import { createHmac, randomUUID } from 'node:crypto';
import { verifyWebhookSignature, WEBHOOK_SIGNATURE_HEADER } from '@zkzok/app-sdk/connections';
import type {
  CarrierShipment,
  CarrierService,
  ShipmentRequest,
  ShippingAppConnector,
  ShippingCarrier,
  ShippingQuote,
  ShippingRateRequest,
  VerifiedShippingWebhook,
} from '@zkzok/app-sdk/shipping';
import { z } from 'zod';
import type { ShippingAppRegistry } from './registry.ts';

/** Where the simulator is and the secret its webhooks are signed with. */
export interface SimulatedShippingOptions {
  /** The simulator's pages (labels, tracking) as browsers reach them. */
  readonly publicUrl: string;
  readonly webhookSecret: string;
}

/**
 * Derives the simulator's keys from the server's secret, so the API (which hears the
 * webhooks and serves the simulator's pages) needs no other setting: the key its event
 * endpoint asks for, and the secret its webhooks are signed with.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The key and the webhook secret.
 */
export function createShippingSimulatorKeys(secret: string): {
  readonly apiKey: string;
  readonly webhookSecret: string;
} {
  const hashPurpose = (purpose: string) =>
    createHmac('sha256', secret).update(`shipping-simulator:${purpose}`).digest('hex');
  return {
    apiKey: `ship_sim_${hashPurpose('api-key')}`,
    webhookSecret: `whsec_${hashPurpose('webhook')}`,
  };
}

/** The simulator's keys: `ship_<test|live>_sim_<8+ characters>`. */
const SIMULATOR_KEY = /^ship_(test|live)_sim_[A-Za-z0-9]{8,}$/u;

/** A service's price in major units: a base and a price per started kilogram. */
interface SimulatedService extends CarrierService {
  readonly base: number;
  readonly perKg: number;
  readonly minDays: number;
  readonly maxDays: number;
}

/** Each simulated app's services and the countries it picks up from. */
const SIMULATED_CARRIERS: Readonly<
  Record<string, { readonly countries: readonly string[]; readonly services: SimulatedService[] }>
> = {
  aramex: {
    countries: ['JO', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG'],
    services: [
      { code: 'standard', name: 'Standard', base: 3, perKg: 1, minDays: 2, maxDays: 3 },
      { code: 'express', name: 'Express', base: 5, perKg: 1, minDays: 1, maxDays: 1 },
    ],
  },
  smsa: {
    countries: ['SA', 'AE', 'KW', 'BH', 'OM', 'JO'],
    services: [{ code: 'standard', name: 'Standard', base: 4, perKg: 1, minDays: 2, maxDays: 4 }],
  },
  dhl: {
    countries: ['JO', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'EG', 'IQ', 'SY'],
    services: [{ code: 'express', name: 'Express', base: 9, perKg: 2, minDays: 1, maxDays: 3 }],
  },
};

/** The currencies the simulator quotes in: every store currency the platform offers. */
const SIMULATOR_CURRENCIES = ['JOD', 'USD', 'EUR', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'EGP'];

/** A simulated webhook's body. */
const SIMULATED_EVENT = z.object({
  id: z.string().min(1).max(100),
  type: z.string().min(1).max(60),
  tracking: z
    .object({
      shipmentRef: z.string().min(1).max(100),
      status: z.enum([
        'labelCreated',
        'inTransit',
        'outForDelivery',
        'delivered',
        'failedAttempt',
        'returned',
      ]),
      occurredAt: z.iso.datetime(),
    })
    .optional(),
  remittance: z
    .object({
      batchRef: z.string().min(1).max(100),
      amount: z.number().int().nonnegative(),
      currency: z.string().length(3),
      remittedAt: z.iso.datetime(),
      shipments: z
        .array(z.object({ shipmentRef: z.string().min(1), amount: z.number().int() }))
        .max(500),
    })
    .optional(),
});

/**
 * The digits of a currency's minor unit (JOD: 3, USD: 2).
 *
 * @param currency - The ISO currency.
 * @returns The digits.
 */
function readCurrencyDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * Prices a parcel with each of a carrier's services: the base plus a price per started
 * kilogram, three times over when it crosses a border.
 *
 * @param services - The carrier's services.
 * @param request - The parcel and where it goes.
 * @returns The quotes.
 */
export function calculateSimulatedParcelRates(
  services: readonly SimulatedService[],
  request: ShippingRateRequest,
): ShippingQuote[] {
  const kilograms = Math.max(1, Math.ceil(request.parcel.weightGrams / 1000));
  const abroad = request.origin.country !== request.destination.country ? 3 : 1;
  const unit = 10 ** readCurrencyDigits(request.currency);
  return services.map((service) => ({
    service: service.code,
    amount: (service.base + service.perKg * (kilograms - 1)) * abroad * unit,
    currency: request.currency,
    minDays: service.minDays + (abroad > 1 ? 2 : 0),
    maxDays: service.maxDays + (abroad > 1 ? 3 : 0),
  }));
}

/**
 * Builds the simulated carrier of one store's connection.
 *
 * @param options - Where the simulator is and its secret.
 * @param services - The app's services.
 * @param apiKey - The store's key (`down` in it fails every call).
 * @param bought - The app's labels by idempotency key, shared by its carriers.
 * @returns The carrier.
 */
function createSimulatedCarrier(
  options: SimulatedShippingOptions,
  services: readonly SimulatedService[],
  apiKey: string,
  bought: Map<string, CarrierShipment>,
): ShippingCarrier {
  const down = apiKey.includes('down');
  const refuseWhenDown = () =>
    down ? Promise.reject(new Error('The simulated carrier is down.')) : null;
  return {
    quoteRates(request) {
      return refuseWhenDown() ?? Promise.resolve(calculateSimulatedParcelRates(services, request));
    },
    createShipment(request: ShipmentRequest) {
      const refused = refuseWhenDown();
      if (refused) return refused;
      const known = bought.get(request.idempotencyKey);
      if (known) return Promise.resolve(known);
      const quote = calculateSimulatedParcelRates(services, request).find(
        (candidate) => candidate.service === request.service,
      );
      if (!quote) return Promise.reject(new Error('Unknown service.'));
      const shipmentRef = `shp_sim_${randomUUID().replaceAll('-', '')}`;
      const trackingNumber = `SIM${String(Date.now()).slice(-10)}`;
      const shipment: CarrierShipment = {
        shipmentRef,
        trackingNumber,
        trackingUrl: `${options.publicUrl}/track/${trackingNumber}`,
        labelUrl: `${options.publicUrl}/labels/${shipmentRef}.pdf`,
        cost: quote.amount,
        currency: quote.currency,
      };
      bought.set(request.idempotencyKey, shipment);
      return Promise.resolve(shipment);
    },
    cancelShipment() {
      return refuseWhenDown() ?? Promise.resolve();
    },
    verifyWebhook(headers, body) {
      if (
        !verifyWebhookSignature(options.webhookSecret, body, headers.get(WEBHOOK_SIGNATURE_HEADER))
      ) {
        return Promise.resolve(null);
      }
      const event = SIMULATED_EVENT.safeParse(JSON.parse(body));
      if (!event.success) return Promise.resolve(null);
      const { id, type, tracking, remittance } = event.data;
      const verified: VerifiedShippingWebhook = {
        eventId: id,
        type,
        ...(tracking
          ? { tracking: { ...tracking, occurredAt: new Date(tracking.occurredAt) } }
          : {}),
        ...(remittance
          ? { remittance: { ...remittance, remittedAt: new Date(remittance.remittedAt) } }
          : {}),
      };
      return Promise.resolve(verified);
    },
  };
}

/**
 * The shipping apps' connectors while the simulator plays them (P5-08): connected with an
 * account number and a simulator key like a real carrier.
 *
 * @param options - Where the simulator is and its secret.
 * @returns The registry.
 * @see calculateSimulatedParcelRates - the rates it answers.
 */
export function createSimulatedShippingRegistry(
  options: SimulatedShippingOptions,
): ShippingAppRegistry {
  const made = new Map(
    Object.entries(SIMULATED_CARRIERS).map(([appId, carrier]): [string, ShippingAppConnector] => {
      const bought = new Map<string, CarrierShipment>();
      return [
        appId,
        {
          credentialFields: [
            { name: 'accountNumber', secret: false },
            { name: 'apiKey', secret: true },
          ],
          currencies: SIMULATOR_CURRENCIES,
          countries: carrier.countries,
          services: carrier.services.map(({ code, name }) => ({ code, name })),
          readDashboardUrl: () => `${options.publicUrl}/dashboard`,
          checkCredentials(credentials, mode) {
            const key = SIMULATOR_KEY.exec(credentials['apiKey'] ?? '');
            if (!key || !/^\d{4,12}$/u.test(credentials['accountNumber'] ?? '')) {
              return Promise.resolve('invalid');
            }
            return Promise.resolve(key[1] === mode ? null : 'modeMismatch');
          },
          registerWebhook: () => Promise.resolve({ id: null, secret: null }),
          removeWebhook: () => Promise.resolve(),
          createCarrier: (connection) =>
            createSimulatedCarrier(
              options,
              carrier.services,
              connection.credentials['apiKey'] ?? '',
              bought,
            ),
        },
      ];
    }),
  );
  return (appId) => made.get(appId) ?? null;
}
