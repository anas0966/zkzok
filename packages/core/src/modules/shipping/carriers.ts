/**
 * A store's carriers (P5-08, ADR-0032): the shipping apps connected with the merchant's own
 * account, and the live rates they quote at checkout. A live rate asks its app for the parcel
 * (the cart's weight in the store's default box) within 3 seconds; an answer is reused for 10
 * minutes for the same destination and weight, so the order is placed at the price the
 * shopper saw. An app that is not connected, fails or is late gives the rate's backup price,
 * or hides it when the merchant set none.
 * @module shipping
 */
import type { AppMode } from '@zkzok/app-sdk/connections';
import type { CarrierService, ShippingAddress, ShippingCarrier } from '@zkzok/app-sdk/shipping';
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import type { FieldCipher } from '../../field-cipher.ts';
import type { ShippingAppRegistry } from './registry.ts';
import {
  findAppListing,
  listAppConnections,
  readStoreAppConnection,
  type AppConnectionStatus,
} from '../apps/index.ts';
import { readDefaultShippingPackage } from './packages.ts';
import type { ShippingRateCarrier } from './rules.ts';

export type { ShippingAppRegistry } from './registry.ts';

/** What the carrier services need. */
export interface ShippingCarrierDependencies {
  readonly database: DatabaseClient;
  readonly carriers: ShippingAppRegistry;
  /** Opens the merchants' keys. */
  readonly cipher: FieldCipher;
  /** The API's public address, where carriers send each store's webhooks. */
  readonly webhookBaseUrl: string;
  /** How long a live rate waits for its app (3 seconds unless a test shortens it). */
  readonly quoteTimeoutMs?: number | undefined;
}

/** A live rate the checkout asks to price. */
export interface LiveRateToQuote {
  readonly id: string;
  readonly carrier: ShippingRateCarrier;
}

/** What the checkout knows of the order to price. */
export interface LiveRateOrder {
  readonly origin: ShippingAddress;
  readonly destination: ShippingAddress;
  /** The goods' weight, without the box. */
  readonly itemsWeightGrams: number;
  /** The store's currency. */
  readonly currency: string;
  /** The cash the courier collects, in minor units, or `null` when prepaid. */
  readonly codAmount: number | null;
}

/** A live rate's price for the order: from the app, or its backup. */
export interface LiveRatePrice {
  readonly price: number;
  readonly minDays: number | null;
  readonly maxDays: number | null;
  /** Whether the app answered (false: the backup price). */
  readonly live: boolean;
}

/** How long a live rate waits for its app. */
export const LIVE_RATE_TIMEOUT_MS = 3000;

/** How long an app's answer is reused for the same parcel and destination. */
export const LIVE_RATE_CACHE_MS = 10 * 60_000;

/** A box's size when the store has none (30 × 20 × 10 cm, no weight of its own). */
export const FALLBACK_SHIPPING_BOX = { lengthCm: 30, widthCm: 20, heightCm: 10, weightGrams: 0 };

/** Recent answers per registry (each test's registry has its own), by store, app and parcel. */
const recentQuotes = new WeakMap<
  ShippingAppRegistry,
  Map<string, { readonly until: number; readonly value: LiveRatePrice | null }>
>();

/**
 * A live rate's price when its app does not answer: the merchant's backup price, or `null` to
 * hide the rate.
 *
 * @param carrier - The rate's carrier.
 * @returns The backup price, or `null`.
 */
export function describeLiveRateFallback(carrier: ShippingRateCarrier): LiveRatePrice | null {
  return carrier.fallbackPrice === null
    ? null
    : { price: carrier.fallbackPrice, minDays: null, maxDays: null, live: false };
}

/**
 * Builds a store's carrier for a shipping app from its saved connection.
 *
 * @param deps - The connectors, cipher and API address.
 * @param tx - The store's transaction.
 * @param storeId - The store.
 * @param appId - The app.
 * @returns The carrier, or `null` without a working connection.
 * @see readStoreAppConnection - the opened connection.
 */
export async function resolveStoreCarrier(
  deps: Pick<ShippingCarrierDependencies, 'carriers' | 'cipher' | 'webhookBaseUrl'>,
  tx: TenantTransaction,
  storeId: string,
  appId: string,
): Promise<ShippingCarrier | null> {
  const connector = deps.carriers(appId);
  if (!connector) return null;
  const connection = await readStoreAppConnection(deps, tx, storeId, appId);
  return connection ? connector.createCarrier(connection) : null;
}

/**
 * Waits for a promise, at most some milliseconds.
 *
 * @param work - The promise.
 * @param timeoutMs - The limit.
 * @returns Its value.
 * @throws Error when late, or the promise's own error.
 */
export async function waitAtMost<Value>(work: Promise<Value>, timeoutMs: number): Promise<Value> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('The carrier did not answer in time.'));
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Prices a checkout's live rates: each app is asked once for the parcel (the cart's weight in
 * the store's default box), within the time limit, and its services' quotes priced. A rate
 * whose app does not answer takes its backup price, or is hidden (`null`) without one.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param storeId - The store.
 * @param rates - The zone's live rates the order may use.
 * @param order - From where to where, the goods' weight and the currency.
 * @param now - The moment (tests set it).
 * @returns Each rate's price, by rate id.
 * @see resolveStoreCarrier - each app's carrier.
 */
export async function calculateLiveShippingRates(
  deps: ShippingCarrierDependencies,
  storeId: string,
  rates: readonly LiveRateToQuote[],
  order: LiveRateOrder,
  now: Date = new Date(),
): Promise<Map<string, LiveRatePrice | null>> {
  const prices = new Map<string, LiveRatePrice | null>();
  if (rates.length === 0) return prices;
  let cache = recentQuotes.get(deps.carriers);
  if (!cache) {
    cache = new Map();
    recentQuotes.set(deps.carriers, cache);
  }
  const reused = cache;
  const { box, carriers } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const found = new Map<string, ShippingCarrier | null>();
    for (const appId of new Set(rates.map((rate) => rate.carrier.appId))) {
      found.set(appId, await resolveStoreCarrier(deps, tx, storeId, appId));
    }
    return {
      box: (await readDefaultShippingPackage(tx)) ?? FALLBACK_SHIPPING_BOX,
      carriers: found,
    };
  });
  const parcel = {
    weightGrams: Math.max(1, order.itemsWeightGrams + box.weightGrams),
    lengthCm: box.lengthCm,
    widthCm: box.widthCm,
    heightCm: box.heightCm,
  };
  const describeFallback = (rate: LiveRateToQuote) => describeLiveRateFallback(rate.carrier);
  const parcelKey = [
    order.destination.country,
    order.destination.region ?? '',
    String(parcel.weightGrams),
    order.currency,
    String(order.codAmount ?? 0),
  ].join(':');
  await Promise.all(
    [...carriers].map(async ([appId, carrier]) => {
      const appRates = rates.filter((rate) => rate.carrier.appId === appId);
      const pending = appRates.filter((rate) => {
        const hit = reused.get(`${storeId}:${rate.id}:${parcelKey}`);
        if (hit && hit.until > now.getTime()) prices.set(rate.id, hit.value);
        return !prices.has(rate.id);
      });
      if (pending.length === 0) return;
      const quotes = carrier
        ? await waitAtMost(
            // A carrier that throws instead of rejecting must not break the checkout either.
            Promise.resolve().then(() => carrier.quoteRates({ ...order, parcel })),
            deps.quoteTimeoutMs ?? LIVE_RATE_TIMEOUT_MS,
          ).catch(() => null)
        : null;
      for (const rate of pending) {
        const quote = quotes?.find(
          (candidate) =>
            candidate.service === rate.carrier.service && candidate.currency === order.currency,
        );
        if (!quote) {
          prices.set(rate.id, describeFallback(rate));
          continue;
        }
        const value = {
          price: quote.amount,
          minDays: quote.minDays,
          maxDays: quote.maxDays,
          live: true,
        };
        prices.set(rate.id, value);
        // Only an app's answer is kept: a failure is asked again on the next checkout.
        reused.set(`${storeId}:${rate.id}:${parcelKey}`, {
          until: now.getTime() + LIVE_RATE_CACHE_MS,
          value,
        });
      }
    }),
  );
  return prices;
}

/** A shipping app connected to the store, with the services a live rate may use (121). */
export interface StoreCarrier {
  readonly appId: string;
  readonly appName: string;
  readonly mode: AppMode;
  readonly status: AppConnectionStatus;
  readonly services: readonly CarrierService[];
}

/**
 * Lists the store's connected shipping apps with their services (screens 42 and 121).
 *
 * @param deps - The database, connectors and API address.
 * @param userId - Who asks (settings: view).
 * @param storeId - The store.
 * @returns The carriers, in the order they were connected.
 * @throws AppError `NOT_FOUND`, `FORBIDDEN`.
 * @see listAppConnections - the connections.
 */
export async function listStoreCarriers(
  deps: Omit<ShippingCarrierDependencies, 'cipher'>,
  userId: string,
  storeId: string,
): Promise<StoreCarrier[]> {
  const connections = await listAppConnections(
    { database: deps.database, connectors: deps.carriers, webhookBaseUrl: deps.webhookBaseUrl },
    userId,
    storeId,
    'shipping',
  );
  return connections.map((connection) => ({
    appId: connection.appId,
    appName: findAppListing(connection.appId)?.name ?? connection.appId,
    mode: connection.mode,
    status: connection.status,
    services: deps.carriers(connection.appId)?.services ?? [],
  }));
}
