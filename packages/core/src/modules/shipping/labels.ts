/**
 * Labels and carriers' events (P5-08, screen 57): a label bought from the store's shipping app
 * for a parcel (a box of the store's, the weight the merchant typed), cancelled when the
 * shipment it was for is not saved; and the carrier's signed webhooks, each handled once:
 * tracking updates and cash remittances, applied to the orders by the functions the API
 * wires in (the orders module's).
 * @module shipping
 */
import type {
  CarrierRemittance,
  CarrierShipment,
  ShipmentTrackingStatus,
  ShippingAddress,
} from '@zkzok/app-sdk/shipping';
import { runInTenantContext } from '@zkzok/db';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  findAppListing,
  listStoreAppConnectionRecords,
  recordAppConnectionEvent,
} from '../apps/index.ts';
import {
  FALLBACK_SHIPPING_BOX,
  LIVE_RATE_TIMEOUT_MS,
  resolveStoreCarrier,
  waitAtMost,
  type ShippingCarrierDependencies,
} from './carriers.ts';
import { ShippingError } from './errors.ts';
import { readDefaultShippingPackage } from './packages.ts';
import { MAX_PACKAGE_WEIGHT_GRAMS } from './rules.ts';
import { shippingEvents, shippingPackages } from './schema.ts';

/** What the fulfilment asks to ship with a label. */
export interface ShippingLabelRequest {
  readonly appId: string;
  readonly service: string;
  /** The box; the store's default when `null`. */
  readonly packageId: string | null;
  /** The parcel's weight, box included, as the merchant weighed it. */
  readonly weightGrams: number;
  readonly origin: ShippingAddress;
  readonly destination: ShippingAddress;
  readonly recipient: { readonly name: string; readonly phone: string; readonly address: string };
  /** The order's reference printed on the label (`#1042`). */
  readonly reference: string;
  readonly currency: string;
  /** The cash the courier collects, in minor units, or `null` when prepaid. */
  readonly codAmount: number | null;
  /** The same key buys one label, however often it is sent. */
  readonly idempotencyKey: string;
}

/** A label bought: the carrier's shipment with the app and service it came from. */
export interface PurchasedShippingLabel extends CarrierShipment {
  readonly appId: string;
  /** The app's name, kept as the shipment's carrier (`Aramex`). */
  readonly appName: string;
  readonly service: string;
}

/** A tracking update as the orders apply it. */
export interface ShipmentTrackingUpdate {
  readonly appId: string;
  readonly shipmentRef: string;
  readonly status: ShipmentTrackingStatus;
  readonly occurredAt: Date;
}

/** How the carrier's events reach the orders (the orders module's functions). */
export interface ShippingWebhookHandlers {
  readonly applyTracking: (storeId: string, update: ShipmentTrackingUpdate) => Promise<void>;
  readonly applyRemittance: (
    storeId: string,
    remittance: CarrierRemittance & { readonly appId: string },
  ) => Promise<void>;
}

/** A label's request as checked. */
const LABEL_REQUEST = z.object({
  appId: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/u),
  service: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/u),
  packageId: z.uuid().nullable(),
  weightGrams: z.number().int().min(1).max(MAX_PACKAGE_WEIGHT_GRAMS),
  idempotencyKey: z.string().min(16).max(100),
});

/**
 * Buys a label from the store's shipping app: the parcel is the chosen box (or the default)
 * at the typed weight; the same idempotency key buys once.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param storeId - The store.
 * @param request - The service, parcel, addresses, recipient and key.
 * @returns The label, its tracking number and what it cost.
 * @throws ShippingError `VALIDATION` naming the field (`weightGrams`, `packageId`…),
 *   `CARRIER_UNAVAILABLE` (not a connected shipping app), `CARRIER_FAILED` (refused or
 *   unreachable: nothing was bought).
 * @see cancelShippingLabel - undoing it.
 */
export async function requestShippingLabel(
  deps: ShippingCarrierDependencies,
  storeId: string,
  request: ShippingLabelRequest,
): Promise<PurchasedShippingLabel> {
  const checked = LABEL_REQUEST.safeParse(request);
  if (!checked.success) {
    throw new ShippingError('VALIDATION', String(checked.error.issues[0]?.path[0] ?? 'input'));
  }
  const listing = findAppListing(request.appId);
  if (listing?.category !== 'shipping') throw new ShippingError('CARRIER_UNAVAILABLE');
  const { carrier, box } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const chosen = request.packageId
      ? (
          await tx.select().from(shippingPackages).where(eq(shippingPackages.id, request.packageId))
        )[0]
      : await readDefaultShippingPackage(tx);
    if (request.packageId && !chosen) throw new ShippingError('VALIDATION', 'packageId');
    return {
      carrier: await resolveStoreCarrier(deps, tx, storeId, request.appId),
      box: chosen ?? FALLBACK_SHIPPING_BOX,
    };
  });
  if (!carrier) throw new ShippingError('CARRIER_UNAVAILABLE');
  const shipment = await Promise.resolve()
    .then(() =>
      carrier.createShipment({
        origin: request.origin,
        destination: request.destination,
        parcel: {
          weightGrams: request.weightGrams,
          lengthCm: box.lengthCm,
          widthCm: box.widthCm,
          heightCm: box.heightCm,
        },
        currency: request.currency,
        codAmount: request.codAmount,
        service: request.service,
        reference: request.reference,
        recipient: request.recipient,
        idempotencyKey: request.idempotencyKey,
      }),
    )
    .catch(() => {
      throw new ShippingError('CARRIER_FAILED');
    });
  return { ...shipment, appId: request.appId, appName: listing.name, service: request.service };
}

/** A carrier's price for a label, by service (screen 57). */
export interface CarrierLabelQuote {
  readonly appId: string;
  readonly appName: string;
  readonly service: string;
  readonly serviceName: string;
  readonly amount: number;
  readonly currency: string;
  readonly minDays: number | null;
  readonly maxDays: number | null;
}

/** A parcel to price with the store's carriers. */
export interface LabelQuoteRequest {
  readonly packageId: string | null;
  readonly weightGrams: number;
  readonly origin: ShippingAddress;
  readonly destination: ShippingAddress;
  readonly currency: string;
  readonly codAmount: number | null;
}

/**
 * Prices a parcel with each of the store's connected carriers, within the live rates' time
 * limit: a carrier that fails or is late is left out.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param storeId - The store.
 * @param request - The box, the weight, the addresses and the currency.
 * @returns Each carrier's services that go there, cheapest first.
 * @throws ShippingError `VALIDATION` (`weightGrams`, `packageId`).
 * @see requestShippingLabel - buying one.
 */
export async function requestShipmentLabelQuotes(
  deps: ShippingCarrierDependencies,
  storeId: string,
  request: LabelQuoteRequest,
): Promise<CarrierLabelQuote[]> {
  if (
    !Number.isInteger(request.weightGrams) ||
    request.weightGrams < 1 ||
    request.weightGrams > MAX_PACKAGE_WEIGHT_GRAMS
  ) {
    throw new ShippingError('VALIDATION', 'weightGrams');
  }
  const { carriers, box } = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const chosen = request.packageId
      ? (
          await tx.select().from(shippingPackages).where(eq(shippingPackages.id, request.packageId))
        )[0]
      : await readDefaultShippingPackage(tx);
    if (request.packageId && !chosen) throw new ShippingError('VALIDATION', 'packageId');
    const connected = (await listStoreAppConnectionRecords(tx, 'shipping')).filter(
      (row) => row.status === 'connected',
    );
    const found = await Promise.all(
      connected.map(async (row) => ({
        appId: row.appId,
        carrier: await resolveStoreCarrier(deps, tx, storeId, row.appId),
      })),
    );
    return { carriers: found, box: chosen ?? FALLBACK_SHIPPING_BOX };
  });
  const answers = await Promise.all(
    carriers.map(async ({ appId, carrier }) => {
      if (!carrier) return [];
      const quotes = await waitAtMost(
        Promise.resolve().then(() =>
          carrier.quoteRates({
            origin: request.origin,
            destination: request.destination,
            parcel: {
              weightGrams: request.weightGrams,
              lengthCm: box.lengthCm,
              widthCm: box.widthCm,
              heightCm: box.heightCm,
            },
            currency: request.currency,
            codAmount: request.codAmount,
          }),
        ),
        deps.quoteTimeoutMs ?? LIVE_RATE_TIMEOUT_MS,
      ).catch(() => []);
      const connector = deps.carriers(appId);
      return quotes
        .filter((quote) => quote.currency === request.currency)
        .map((quote) => ({
          appId,
          appName: findAppListing(appId)?.name ?? appId,
          service: quote.service,
          serviceName:
            connector?.services.find((service) => service.code === quote.service)?.name ??
            quote.service,
          amount: quote.amount,
          currency: quote.currency,
          minDays: quote.minDays,
          maxDays: quote.maxDays,
        }));
    }),
  );
  return answers.flat().sort((a, b) => a.amount - b.amount);
}

/**
 * Cancels a label (when the shipment it was bought for was not saved). Best effort: a
 * carrier that refuses leaves an unused label the merchant can void at the carrier.
 *
 * @param deps - The database, connectors, cipher and API address.
 * @param storeId - The store.
 * @param appId - The shipping app.
 * @param shipmentRef - The carrier's id of the shipment.
 * @returns Whether the carrier cancelled it.
 */
export async function cancelShippingLabel(
  deps: ShippingCarrierDependencies,
  storeId: string,
  appId: string,
  shipmentRef: string,
): Promise<boolean> {
  const carrier = await runInTenantContext(deps.database, { storeId }, (tx) =>
    resolveStoreCarrier(deps, tx, storeId, appId),
  );
  if (!carrier) return false;
  return Promise.resolve()
    .then(() => carrier.cancelShipment(shipmentRef))
    .then(
      () => true,
      () => false,
    );
}

/**
 * Handles a shipping app's webhook for a store: the store's carrier checks it, an event seen
 * before is left alone, a tracking update or a remittance goes to the orders, then the event
 * is kept (and shown as the connection's last). The orders' handlers are idempotent, so an
 * event applied but not yet kept is applied again harmlessly.
 *
 * @param deps - The database, connectors, cipher, API address and the orders' handlers.
 * @param appId - The app the webhook is addressed to.
 * @param storeId - The store, from the webhook's address.
 * @param headers - The request's headers.
 * @param body - The raw body.
 * @returns `handled` or `duplicate`.
 * @throws ShippingError `NOT_FOUND` (not a connected shipping app), `INVALID_SIGNATURE`.
 * @see requestShippingLabel - the shipments it follows.
 */
export async function handleShippingWebhook(
  deps: ShippingCarrierDependencies & ShippingWebhookHandlers,
  appId: string,
  storeId: string,
  headers: Headers,
  body: string,
): Promise<'handled' | 'duplicate'> {
  if (findAppListing(appId)?.category !== 'shipping') throw new ShippingError('NOT_FOUND');
  const carrier = await runInTenantContext(deps.database, { storeId }, (tx) =>
    resolveStoreCarrier(deps, tx, storeId, appId),
  );
  if (!carrier) throw new ShippingError('NOT_FOUND');
  const event = await Promise.resolve()
    .then(() => carrier.verifyWebhook(headers, body))
    .catch(() => null);
  if (!event) throw new ShippingError('INVALID_SIGNATURE');
  const [seen] = await runInTenantContext(deps.database, { storeId }, (tx) =>
    tx
      .select({ id: shippingEvents.id })
      .from(shippingEvents)
      .where(and(eq(shippingEvents.appId, appId), eq(shippingEvents.eventId, event.eventId))),
  );
  if (seen) return 'duplicate';
  if (event.tracking) await deps.applyTracking(storeId, { appId, ...event.tracking });
  if (event.remittance) await deps.applyRemittance(storeId, { appId, ...event.remittance });
  return runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [kept] = await tx
      .insert(shippingEvents)
      .values({ storeId, appId, eventId: event.eventId, type: event.type })
      .onConflictDoNothing()
      .returning({ id: shippingEvents.id });
    if (!kept) return 'duplicate';
    await recordAppConnectionEvent(tx, appId, event.type);
    return 'handled';
  });
}
