/**
 * The shipping apps' contract (P5-08, ADR-0032): what the platform asks of a carrier. Live
 * rates for a parcel at checkout, a label and tracking number when an order ships, cancelling
 * an unused label, and the signed events it sends back: tracking updates and the remittance
 * of cash collected on delivery. A carrier is connected to a store with the merchant's own
 * account, like a payment app.
 * @module app-sdk
 */
import type { AppConnection, AppConnector } from './connections.ts';

/** Where a parcel leaves from or goes to. */
export interface ShippingAddress {
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
  /** The governorate or region's code, when known. */
  readonly region: string | null;
  readonly city: string | null;
  readonly postalCode: string | null;
}

/** A parcel: its weight with the box, and the box's size. */
export interface ShippingParcel {
  readonly weightGrams: number;
  readonly lengthCm: number;
  readonly widthCm: number;
  readonly heightCm: number;
}

/** What the platform asks a carrier to price. */
export interface ShippingRateRequest {
  readonly origin: ShippingAddress;
  readonly destination: ShippingAddress;
  readonly parcel: ShippingParcel;
  /** The ISO currency the store sells in; the carrier answers in it. */
  readonly currency: string;
  /** The cash the courier collects on delivery, in minor units (`null` when prepaid). */
  readonly codAmount: number | null;
}

/** One of a carrier's services priced for a parcel. */
export interface ShippingQuote {
  /** The carrier's code of the service (`express`). */
  readonly service: string;
  /** In minor units of the request's currency. */
  readonly amount: number;
  readonly currency: string;
  readonly minDays: number | null;
  readonly maxDays: number | null;
}

/** What the platform asks a carrier to ship. */
export interface ShipmentRequest extends ShippingRateRequest {
  readonly service: string;
  /** The order's reference the carrier prints (`#1042`). */
  readonly reference: string;
  /** The person it goes to. */
  readonly recipient: { readonly name: string; readonly phone: string; readonly address: string };
  /** The same key asked twice buys one label. */
  readonly idempotencyKey: string;
}

/** A shipment bought from a carrier. */
export interface CarrierShipment {
  /** The carrier's id of the shipment. */
  readonly shipmentRef: string;
  readonly trackingNumber: string;
  /** Where the shopper follows it at the carrier. */
  readonly trackingUrl: string;
  /** The label to print (a PDF). */
  readonly labelUrl: string;
  /** What the label cost the merchant, in minor units. */
  readonly cost: number;
  readonly currency: string;
}

/** A shipment's state at the carrier, as its tracking events report it. */
export const SHIPMENT_TRACKING_STATUSES = [
  'labelCreated',
  'inTransit',
  'outForDelivery',
  'delivered',
  'failedAttempt',
  'returned',
] as const;
export type ShipmentTrackingStatus = (typeof SHIPMENT_TRACKING_STATUSES)[number];

/** A carrier's remittance of the cash it collected on delivery, shipment by shipment. */
export interface CarrierRemittance {
  /** The carrier's batch reference. */
  readonly batchRef: string;
  /** In minor units. */
  readonly amount: number;
  readonly currency: string;
  readonly remittedAt: Date;
  /** The shipments it pays for, with what each collected. */
  readonly shipments: readonly { readonly shipmentRef: string; readonly amount: number }[];
}

/** A carrier's webhook, verified. */
export interface VerifiedShippingWebhook {
  /** The carrier's event id, handled once. */
  readonly eventId: string;
  readonly type: string;
  /** A tracking update of a shipment. */
  readonly tracking?: {
    readonly shipmentRef: string;
    readonly status: ShipmentTrackingStatus;
    readonly occurredAt: Date;
  };
  /** A remittance of cash collected on delivery. */
  readonly remittance?: CarrierRemittance;
}

/** A carrier as a store's connection builds it. */
export interface ShippingCarrier {
  /**
   * Prices a parcel with each of the carrier's services that reach the destination.
   *
   * @param request - From where to where, the parcel and the currency.
   * @returns The quotes (none when it does not go there).
   */
  quoteRates(request: ShippingRateRequest): Promise<ShippingQuote[]>;
  /**
   * Buys a label: the shipment, its tracking number and the label to print.
   *
   * @param request - The parcel, the service and the recipient.
   * @returns The shipment.
   */
  createShipment(request: ShipmentRequest): Promise<CarrierShipment>;
  /**
   * Cancels a label not used yet (the carrier refunds it when it does).
   *
   * @param shipmentRef - The carrier's id of the shipment.
   * @returns Resolves once cancelled.
   */
  cancelShipment(shipmentRef: string): Promise<void>;
  /**
   * Verifies a webhook the carrier sent the store's address.
   *
   * @param headers - The request's headers.
   * @param body - The raw body.
   * @returns The event, or `null` when it is not genuine.
   */
  verifyWebhook(headers: Headers, body: string): Promise<VerifiedShippingWebhook | null>;
}

/** One of a carrier's services, as the merchant picks it for a live rate (121). */
export interface CarrierService {
  readonly code: string;
  readonly name: string;
}

/**
 * A shipping app as the platform connects it to a store (P5-08, ADR-0032): the shared
 * connection, the countries it ships from, its services, and the carrier it builds.
 */
export interface ShippingAppConnector extends AppConnector {
  /** The ISO countries it picks up from. */
  readonly countries: readonly string[];
  readonly services: readonly CarrierService[];
  /**
   * Builds the carrier of a store's connection.
   *
   * @param connection - The store's keys, mode and webhook.
   * @returns The carrier.
   */
  createCarrier(connection: AppConnection): ShippingCarrier;
}
