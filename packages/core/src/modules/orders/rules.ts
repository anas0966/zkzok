/**
 * Order rules (P4-05): the shopper's details checked against the store's checkout settings
 * and markets, the order's totals (tax included in prices or added to them), the
 * cash-on-delivery code kept as an HMAC, and the order's tracking token. Amounts are in the
 * store currency's minor unit (ADR-0016).
 * @module orders
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { calculateTaxAmount } from '../checkout/tax-rules.ts';
import { normalizePhoneNumber } from '../notifications/rules.ts';
import { isCountryRegion, listCountryRegions } from '../stores/regions.ts';
import { convertEasternDigits } from '../stores/money.ts';
import { OrderError } from './errors.ts';

/** Where an order stands (P4-06 adds fulfilment and refunds). */
export const ORDER_STATUSES = [
  'unconfirmed',
  'awaiting_payment',
  'confirmed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** How an order is paid (card apps join in phase 5). */
export const PAYMENT_METHODS = ['cod', 'bank_transfer'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** What an order's timeline records (P4-06). */
export const ORDER_EVENT_KINDS = [
  'placed',
  'confirmedByCode',
  'confirmedManually',
  'markedPaid',
  'cancelled',
  'note',
  'fulfilled',
  'delivered',
  'returnCreated',
  'returnApproved',
  'returnDeclined',
  'returnReceived',
  'returnClosed',
  'refundRequested',
  'refunded',
  'refundDeclined',
] as const;
export type OrderEventKind = (typeof ORDER_EVENT_KINDS)[number];

/** Where an order's payment stands; the refunded two from P4-07. */
export const PAYMENT_STATUSES = ['pending', 'paid', 'partially_refunded', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** A return's way: requested, then approved or declined; approved, received, then closed. */
export const RETURN_STATUSES = ['requested', 'approved', 'declined', 'received', 'closed'] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];

/** A refund: done, or awaiting a member without a refund limit (owner's decision, P4-07b). */
export const REFUND_STATUSES = ['pending_approval', 'completed', 'declined'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/** How a refund is paid back: recorded, not sent (no online payments yet). */
export const REFUND_METHODS = ['bank_transfer', 'cash'] as const;
export type RefundMethod = (typeof REFUND_METHODS)[number];

/** The longest return or refund reason. */
export const MAX_RETURN_REASON_LENGTH = 500;

/** An order's amounts a refund is figured from. */
export interface RefundableOrder {
  readonly subtotal: number;
  readonly shipping: number;
  readonly tax: number;
  readonly taxIncluded: boolean;
}

/**
 * Figures what a refund pays back: each line's units at the price paid, their share of a tax
 * added on top (none when prices include it), and the shipping when chosen. The cash-on-delivery
 * fee is never paid back.
 *
 * @param order - The order's amounts.
 * @param lines - Each refunded line's units, of how many, at what total.
 * @param shipping - The shipping to pay back (0 for none).
 * @returns The amount and the shipping within it, in minor units.
 */
export function calculateRefundAmount(
  order: RefundableOrder,
  lines: readonly {
    readonly quantity: number;
    readonly ofQuantity: number;
    readonly lineTotal: number;
  }[],
  shipping: number,
): { amount: number; shipping: number } {
  const items = lines.reduce(
    (sum, line) => sum + Math.round((line.lineTotal * line.quantity) / line.ofQuantity),
    0,
  );
  const tax =
    order.taxIncluded || order.subtotal === 0
      ? 0
      : Math.min(order.tax, Math.round((order.tax * items) / order.subtotal));
  return { amount: items + tax + shipping, shipping };
}

/**
 * Tells an order's payment status once refunds have paid back an amount.
 *
 * @param total - The order's total.
 * @param refunded - What completed refunds paid back.
 * @returns Refunded when all of it, partially refunded otherwise.
 */
export function describeRefundedPaymentStatus(total: number, refunded: number): PaymentStatus {
  return refunded >= total ? 'refunded' : 'partially_refunded';
}

/** How much of an order has shipped (P4-07). */
export const FULFILLMENT_STATUSES = ['unfulfilled', 'partial', 'fulfilled'] as const;
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

/** Where a shipment is: on its way, or handed to the customer. */
export const SHIPMENT_STATUSES = ['shipped', 'delivered'] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** The longest carrier name and tracking number. */
export const MAX_TRACKING_LENGTH = 100;

/**
 * Tells how much of an order has shipped, from each line's ordered and shipped units.
 *
 * @param lines - Each line's units, and how many have shipped.
 * @returns Unfulfilled, partial or fulfilled.
 */
export function describeFulfillmentStatus(
  lines: readonly { readonly quantity: number; readonly fulfilledQuantity: number }[],
): FulfillmentStatus {
  const shipped = lines.reduce((sum, line) => sum + line.fulfilledQuantity, 0);
  if (shipped === 0) return 'unfulfilled';
  return lines.every((line) => line.fulfilledQuantity >= line.quantity) ? 'fulfilled' : 'partial';
}

/** The statuses an order may be cancelled from (fulfilled orders are returned, P4-07). */
export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  'unconfirmed',
  'awaiting_payment',
  'confirmed',
];

/** The longest team note. */
export const MAX_ORDER_NOTE_LENGTH = 2000;

/** The longest reason for a cancellation. */
export const MAX_CANCEL_REASON_LENGTH = 500;

/** An order's first number in a store. */
export const FIRST_ORDER_NUMBER = 1001;

/** Minutes a cash-on-delivery code lasts. */
export const CODE_LIFETIME_MINUTES = 10;

/** Wrong tries before a code is locked (a new one must be sent). */
export const MAX_CODE_ATTEMPTS = 5;

/** Seconds between two sends of a code. */
export const CODE_RESEND_SECONDS = 60;

/** Codes sent to a number per store and hour. */
export const CODE_SENDS_PER_HOUR = 5;

/** The longest order note. */
const MAX_NOTE_LENGTH = 500;

/** The longest text field of an address. */
const MAX_FIELD_LENGTH = 200;

/** The shopper's details as the checkout form sends them. */
export interface CheckoutDetailsInput {
  readonly email?: string | null | undefined;
  readonly phone: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly company?: string | null | undefined;
  readonly address1: string;
  readonly address2?: string | null | undefined;
  readonly city: string;
  /** ISO 3166-2, for a country with governorates. */
  readonly region?: string | null | undefined;
  readonly postalCode?: string | null | undefined;
  readonly country: string;
  readonly note?: string | null | undefined;
  readonly marketingConsent?: boolean | null | undefined;
}

/** The checked details, as the order keeps them. */
export interface CheckoutDetails {
  readonly email: string | null;
  /** E.164. */
  readonly phone: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string | null;
  readonly address1: string;
  readonly address2: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly country: string;
  readonly note: string | null;
  readonly marketingConsent: boolean;
}

/** The checkout settings that decide the form (P4-03b). */
export interface CheckoutFormSettings {
  readonly contactMethod: 'phoneOrEmail' | 'phone' | 'email';
  readonly companyField: 'hidden' | 'optional' | 'required';
  readonly postalCodeField: 'hidden' | 'optional' | 'required';
  readonly orderNotes: boolean;
}

/** An order's amounts. */
export interface OrderTotals {
  readonly subtotal: number;
  readonly shipping: number;
  readonly codFee: number;
  readonly tax: number;
  /** Whether the tax is inside the other amounts (else added to the total). */
  readonly taxIncluded: boolean;
  readonly total: number;
}

/**
 * Reads an optional text: trimmed, `null` when empty, refused when too long.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @param max - The longest accepted.
 * @returns The text or `null`.
 * @throws OrderError `VALIDATION` on the field.
 */
function readOptionalText(
  value: string | null | undefined,
  field: string,
  max = MAX_FIELD_LENGTH,
): string | null {
  const text = (value ?? '').trim();
  if (text.length > max) throw new OrderError('VALIDATION', field);
  return text === '' ? null : text;
}

/**
 * Reads a required text.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @returns The text.
 * @throws OrderError `VALIDATION` on the field.
 */
function readRequiredText(value: string | null | undefined, field: string): string {
  const text = readOptionalText(value, field);
  if (text === null) throw new OrderError('VALIDATION', field);
  return text;
}

/**
 * Reads a field the checkout settings show, hide or require.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @param requirement - What the settings say.
 * @returns The text, or `null` when hidden or empty.
 * @throws OrderError `VALIDATION` when required and empty, or too long.
 */
function readSettingField(
  value: string | null | undefined,
  field: string,
  requirement: 'hidden' | 'optional' | 'required',
): string | null {
  if (requirement === 'hidden') return null;
  return requirement === 'required'
    ? readRequiredText(value, field)
    : readOptionalText(value, field);
}

/**
 * Checks and normalizes the shopper's details: a phone in E.164 (Arabic digits accepted),
 * an email when the store asks for one, the address in one of the store's markets with a
 * governorate where the country has them, and the fields the checkout settings require.
 *
 * @param input - The form's details.
 * @param context - The checkout settings and the store's market countries.
 * @param context.settings - The settings.
 * @param context.countries - The countries the store sells in.
 * @returns The details.
 * @throws OrderError `VALIDATION` naming the field.
 */
export function parseCheckoutDetails(
  input: CheckoutDetailsInput,
  context: { readonly settings: CheckoutFormSettings; readonly countries: readonly string[] },
): CheckoutDetails {
  const { settings } = context;
  const phone = normalizePhoneNumber(input.phone);
  if (!phone) throw new OrderError('VALIDATION', 'phone');
  const email = readOptionalText(input.email, 'email')?.toLowerCase() ?? null;
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new OrderError('VALIDATION', 'email');
  }
  if (settings.contactMethod === 'email' && email === null) {
    throw new OrderError('VALIDATION', 'email');
  }
  const country = input.country.trim().toUpperCase();
  if (!context.countries.includes(country)) throw new OrderError('VALIDATION', 'country');
  const region = readOptionalText(input.region, 'region')?.toUpperCase() ?? null;
  const hasRegions = listCountryRegions(country).length > 0;
  if (hasRegions ? region === null || !isCountryRegion(country, region) : region !== null) {
    throw new OrderError('VALIDATION', 'region');
  }
  const details: CheckoutDetails = {
    email,
    phone,
    firstName: readRequiredText(input.firstName, 'firstName'),
    lastName: readRequiredText(input.lastName, 'lastName'),
    company: readSettingField(input.company, 'company', settings.companyField),
    address1: readRequiredText(input.address1, 'address1'),
    address2: readOptionalText(input.address2, 'address2'),
    city: readRequiredText(input.city, 'city'),
    region,
    postalCode: readSettingField(input.postalCode, 'postalCode', settings.postalCodeField),
    country,
    note: settings.orderNotes ? readOptionalText(input.note, 'note', MAX_NOTE_LENGTH) : null,
    marketingConsent: input.marketingConsent === true,
  };
  return details;
}

/**
 * Calculates an order's amounts: the tax at the region's rate, taken out of prices that
 * include it or added to them, on shipping and the cash-on-delivery fee too when the store
 * charges tax on shipping.
 *
 * @param input - The amounts and the tax settings.
 * @param input.subtotal - The lines' total.
 * @param input.shipping - The chosen rate's price.
 * @param input.codFee - The zone's cash-on-delivery fee, or 0.
 * @param input.taxRateBasisPoints - The region's rate, or `null` where no tax is collected.
 * @param input.pricesIncludeTax - Whether prices include the tax.
 * @param input.chargeTaxOnShipping - Whether shipping and fees are taxed.
 * @returns The totals.
 * @see calculateTaxAmount - the tax on an amount.
 */
export function calculateOrderTotals(input: {
  readonly subtotal: number;
  readonly shipping: number;
  readonly codFee: number;
  readonly taxRateBasisPoints: number | null;
  readonly pricesIncludeTax: boolean;
  readonly chargeTaxOnShipping: boolean;
}): OrderTotals {
  const fees = input.shipping + input.codFee;
  const taxable = input.subtotal + (input.chargeTaxOnShipping ? fees : 0);
  const tax =
    input.taxRateBasisPoints === null
      ? 0
      : calculateTaxAmount({
          amount: taxable,
          rateBasisPoints: input.taxRateBasisPoints,
          included: input.pricesIncludeTax,
        });
  const taxIncluded = input.pricesIncludeTax;
  return {
    subtotal: input.subtotal,
    shipping: input.shipping,
    codFee: input.codFee,
    tax,
    taxIncluded,
    total: input.subtotal + fees + (taxIncluded ? 0 : tax),
  };
}

/**
 * Makes a cash-on-delivery code: 6 random digits.
 *
 * @returns The code, sent to the shopper and never kept.
 */
export function createConfirmationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Keeps a code as an HMAC bound to its order, under the server's key.
 *
 * @param key - The server's code key.
 * @param orderId - The order.
 * @param code - The code (Arabic digits accepted).
 * @returns The HMAC in hex.
 */
export function hashConfirmationCode(key: Buffer, orderId: string, code: string): string {
  return createHmac('sha256', key)
    .update(`${orderId}:${convertEasternDigits(code.trim())}`)
    .digest('hex');
}

/**
 * Tells, in constant time, whether a typed code is the order's.
 *
 * @param key - The server's code key.
 * @param orderId - The order.
 * @param code - The typed code.
 * @param hash - The kept HMAC.
 * @returns Whether they match.
 */
export function isConfirmationCodeMatch(
  key: Buffer,
  orderId: string,
  code: string,
  hash: string,
): boolean {
  const typed = Buffer.from(hashConfirmationCode(key, orderId, code), 'hex');
  const kept = Buffer.from(hash, 'hex');
  return typed.length === kept.length && timingSafeEqual(typed, kept);
}

/**
 * Makes an order's tracking token: an HMAC of its id under the server's key, so the same
 * order always has the same token (a repeated checkout answers it again) and nobody can make
 * one without the key.
 *
 * @param key - The server's tracking key.
 * @param orderId - The order.
 * @returns The token, 43 characters of base64url.
 * @see hashTrackingToken - what the database keeps.
 */
export function createTrackingToken(key: Buffer, orderId: string): string {
  return createHmac('sha256', key).update(`order:${orderId}`).digest('base64url');
}

/**
 * Takes a tracking token's fingerprint, by which the order is found.
 *
 * @param token - The token.
 * @returns SHA-256 in hex.
 */
export function hashTrackingToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Reads an order's amounts from its row.
 *
 * @param order - The order's amounts as saved.
 * @returns The totals.
 */
export function describeOrderTotals(order: OrderTotals): OrderTotals {
  return {
    subtotal: order.subtotal,
    shipping: order.shipping,
    codFee: order.codFee,
    tax: order.tax,
    taxIncluded: order.taxIncluded,
    total: order.total,
  };
}
