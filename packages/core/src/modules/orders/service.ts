/**
 * The checkout and its orders (P4-05): a quote of what the cart costs delivered somewhere,
 * placing the order (once per idempotency key, its stock reserved, its amounts fixed), the
 * cash-on-delivery code, and the order's page by its tracking token. No person signs in:
 * every call runs in the store's context, from the checkout's routes (ADR-0027).
 * @module orders
 */
import {
  applyCustomerOrderTotals,
  findOrCreateOrderCustomer,
  readCustomerSession,
} from '../customers/index.ts';
import { randomUUID } from 'node:crypto';
import { runInPublicStoreContext, runInTenantContext, type TenantTransaction } from '@zkzok/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { isUniqueViolation } from '../../errors.ts';
import type { FieldCipher } from '../../field-cipher.ts';
import {
  applyCartCheckoutOrder,
  deleteCartByToken,
  readCart,
  type PricedCart,
} from '../cart/index.ts';
import {
  readShopperCheckoutSettings,
  readShopperPaymentSettings,
  readShopperTaxes,
  selectTaxRegion,
} from '../checkout/index.ts';
import { recordOutboxEvent } from '../events/index.ts';
import { VERIFICATION_LIMITS, readStoreOrderLimit } from '../verification/index.ts';
import { countOrdersSince } from './limits.ts';
import { InventoryError, reserveOrderStock } from '../inventory/index.ts';
import {
  NotificationLimitError,
  NotificationSendError,
  maskPhoneNumber,
  sendNotification,
  type NotificationChannel,
} from '../notifications/index.ts';
import {
  createStoreTokenKey,
  type OnlineStoreDependencies,
  type ShopperChoice,
} from '../online-store/index.ts';
import {
  describeLiveRateFallback,
  listAvailableShippingRates,
  readCheckoutShippingZones,
  selectShippingZone,
  type LiveRateOrder,
  type LiveRatePrice,
  type LiveRateToQuote,
  type ShippingRateRecord,
} from '../shipping/index.ts';
import { readPublicStore, readPublicStoreAccount } from '../stores/index.ts';
import { OrderError } from './errors.ts';
import { recordOrderEvent } from './timeline.ts';
import {
  CODE_LIFETIME_MINUTES,
  CODE_RESEND_SECONDS,
  CODE_SENDS_PER_HOUR,
  FIRST_ORDER_NUMBER,
  MAX_CODE_ATTEMPTS,
  calculateOrderTotals,
  describeOrderTotals,
  createConfirmationCode,
  createTrackingToken,
  hashConfirmationCode,
  hashTrackingToken,
  isConfirmationCodeMatch,
  parseCheckoutDetails,
  type CheckoutDetailsInput,
  type CheckoutFormSettings,
  type OrderStatus,
  type OrderTotals,
  type PaymentMethod,
  type PaymentStatus,
} from './rules.ts';
import {
  orderAllocations,
  orderConfirmationCodes,
  orderLines,
  orders,
  storeOrderCounters,
  type OrderAddress,
  type OrderShippingRate,
} from './schema.ts';

/** What the checkout needs: the online store's reads, the cipher, channels and keys. */
export interface OrderDependencies extends OnlineStoreDependencies {
  /** Opens the IBAN for a bank-transfer order's page. */
  readonly cipher: FieldCipher;
  /** WhatsApp, SMS and the local inbox, as the API configures them (P4-02b). */
  readonly channels: readonly NotificationChannel[];
  /** The key cash-on-delivery codes are kept under. */
  readonly codeKey: Buffer;
  /**
   * Whether the store takes cards: a verified store with a payment app connected for its
   * currency (P5-05, P5-06, from the payments module). No cards when absent.
   */
  readonly isCardPaymentReady?: (storeId: string) => Promise<boolean>;
  /**
   * Prices a checkout's live rates with the store's shipping apps (P5-08, from the shipping
   * module). Without it, live rates show their backup price.
   */
  readonly calculateLiveRates?: (
    storeId: string,
    rates: readonly LiveRateToQuote[],
    order: LiveRateOrder,
  ) => Promise<ReadonlyMap<string, LiveRatePrice | null>>;
  /** The key tracking tokens are made with. */
  readonly trackingKey: Buffer;
}

/**
 * Derives the checkout's keys from the server's secret: one for cash-on-delivery codes, one
 * for tracking tokens, each good for nothing else.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The two keys, for `OrderDependencies`.
 * @see createStoreTokenKey - the derivation.
 */
export function createOrderKeys(
  secret: string,
): Pick<OrderDependencies, 'codeKey' | 'trackingKey'> {
  return {
    codeKey: createStoreTokenKey(secret, 'order-code'),
    trackingKey: createStoreTokenKey(secret, 'order-tracking'),
  };
}

/** Where the shopper wants the order, and the choices made so far. */
export interface CheckoutSelection {
  readonly country: string;
  readonly region?: string | null | undefined;
  readonly rateId?: string | null | undefined;
  readonly paymentMethod?: PaymentMethod | null | undefined;
}

/** A shipping rate the shopper may choose, in the store's currency. */
export interface CheckoutRate {
  readonly id: string;
  readonly name: string;
  readonly minDays: number | null;
  readonly maxDays: number | null;
  readonly price: number;
}

/** A way to pay the shopper may choose. */
export interface CheckoutPayment {
  readonly method: PaymentMethod;
  /** The cash-on-delivery fee (0 for a transfer or a card). */
  readonly fee: number;
}

/** Why the cart cannot check out now. */
export type CheckoutBlock = 'emptyCart' | 'currency' | 'soldOut';

/** What the checkout page shows: the cart, the form, the rates, the ways to pay, the totals. */
export interface CheckoutQuote {
  readonly cart: PricedCart;
  /** `null` when the cart may check out. */
  readonly blocked: CheckoutBlock | null;
  readonly form: CheckoutFormSettings & {
    /** The countries the store sells to in its own currency. */
    readonly countries: readonly string[];
    /** Whether cash-on-delivery orders are confirmed by a code. */
    readonly codConfirmation: boolean;
  };
  readonly currency: string;
  readonly shipsThere: boolean;
  readonly rates: readonly CheckoutRate[];
  readonly rateId: string | null;
  readonly payments: readonly CheckoutPayment[];
  readonly paymentMethod: PaymentMethod | null;
  /** With a rate and a way to pay chosen; else `null`. */
  readonly totals: OrderTotals | null;
}

/** An order to place: the shopper's details and choices, and the page's key. */
export interface PlaceOrderInput extends CheckoutDetailsInput {
  /** From the checkout page, 16 to 64 characters: the same key answers the same order. */
  readonly idempotencyKey: string;
  readonly rateId: string;
  readonly paymentMethod: PaymentMethod;
  /**
   * The shopper's session token when signed in (P4-08c), from its header, never the form:
   * the order joins their account's customer.
   */
  readonly customerToken?: string | null | undefined;
}

/** A placed order, as the checkout answers it. */
export interface PlacedOrder {
  readonly orderId: string;
  readonly number: number;
  readonly status: OrderStatus;
  /** The order page's token, given to the shopper; only its fingerprint is kept. */
  readonly trackingToken: string;
  /** For an order waiting for its code: where it was sent, and whether it was delivered. */
  readonly confirmation: { readonly recipientMask: string; readonly delivered: boolean } | null;
}

/** A code just sent. */
export interface ConfirmationCodeSent {
  readonly channel: string;
  readonly recipientMask: string;
  /** When another may be sent. */
  readonly resendAt: Date;
}

/** An order as its page shows it (screen 31). */
export interface OrderView {
  readonly number: number;
  readonly status: OrderStatus;
  readonly paymentMethod: PaymentMethod;
  readonly paymentStatus: PaymentStatus;
  readonly currency: string;
  readonly totals: OrderTotals;
  readonly email: string | null;
  readonly shippingAddress: OrderAddress;
  readonly shippingRate: OrderShippingRate;
  readonly note: string | null;
  readonly lines: readonly {
    readonly productTitle: string;
    readonly variantTitle: string | null;
    readonly quantity: number;
    readonly unitPrice: number;
    readonly lineTotal: number;
  }[];
  readonly createdAt: Date;
  readonly confirmedAt: Date | null;
  /** The transfer's details, whole, while a bank-transfer order waits for its payment. */
  readonly bankTransfer: {
    readonly bankName: string | null;
    readonly accountHolder: string | null;
    readonly iban: string | null;
    readonly cliqAlias: string | null;
    readonly cancelAfterDays: number;
  } | null;
  /** While a cash-on-delivery order waits for its code. */
  readonly confirmation: {
    readonly recipientMask: string;
    /** When another code may be sent (now when none was). */
    readonly resendAt: Date;
  } | null;
}

type OrderRow = typeof orders.$inferSelect;

/** An idempotency key: 16 to 64 URL-safe characters. */
const IDEMPOTENCY_KEY = /^[\w-]{16,64}$/u;

/** A tracking token's shape (`createTrackingToken`). */
const TRACKING_TOKEN = /^[\w-]{43}$/u;

/**
 * Reads everything a checkout decides on: the public store, the priced cart, and the store's
 * checkout, payment, shipping and tax settings.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param choice - Language and market.
 * @returns The facts.
 * @throws OrderError `NOT_FOUND` for a store that is not public, `STORE_CLOSED` for one closed
 *   for its subscription (P5-12).
 */
async function readCheckoutFacts(
  deps: OrderDependencies,
  storeId: string,
  cartToken: string | null,
  choice: ShopperChoice,
) {
  if (!z.uuid().safeParse(storeId).success) throw new OrderError('NOT_FOUND');
  const store = await runInPublicStoreContext(deps.database, storeId, async (tx) => ({
    account: await readPublicStoreAccount(tx),
    shown: await readPublicStore(tx),
  }));
  if (!store.account || !store.shown) throw new OrderError('NOT_FOUND');
  // A store closed for its subscription takes no order (P5-12).
  if (store.shown.closed) throw new OrderError('STORE_CLOSED');
  const [cart, settings, payment, zones, taxes, cardReady] = await Promise.all([
    readCart(deps, storeId, cartToken, choice),
    readShopperCheckoutSettings(deps.database, storeId),
    readShopperPaymentSettings(deps, storeId),
    readCheckoutShippingZones(deps.database, storeId),
    readShopperTaxes(deps.database, storeId),
    deps.isCardPaymentReady?.(storeId) ?? false,
  ]);
  const currency = store.account.defaultCurrency;
  const countries = [
    ...new Set(
      store.shown.markets
        .filter((market) => market.currency === currency)
        .map((market) => market.country),
    ),
  ];
  return {
    accountId: store.account.accountId,
    currency,
    countries,
    // Live rates are priced from the store's first market (its locations are the account's).
    originCountry: store.shown.markets[0]?.country ?? countries[0] ?? '',
    cart,
    settings,
    payment,
    zones,
    taxes,
    cardReady,
  };
}

type CheckoutFacts = Awaited<ReturnType<typeof readCheckoutFacts>>;

/**
 * Finds where a checkout's order goes: what blocks it, the zone of the address and the rates
 * its order may use there.
 *
 * @param facts - The checkout's facts.
 * @param selection - Where the order goes.
 * @returns The block, the destination, its zone, the subtotal and the rates.
 */
function selectCheckoutDestination(facts: CheckoutFacts, selection: CheckoutSelection) {
  const { cart, currency } = facts;
  const counted = cart.lines.filter((line) => line.lineTotal !== null);
  const blocked: CheckoutBlock | null =
    cart.subtotal.currency !== currency
      ? 'currency'
      : cart.lines.length === 0
        ? 'emptyCart'
        : counted.length < cart.lines.length
          ? 'soldOut'
          : null;
  const country = selection.country.trim().toUpperCase();
  const typedRegion = selection.region?.trim().toUpperCase() ?? '';
  const region = typedRegion === '' ? null : typedRegion;
  const zone = (facts.countries as readonly string[]).includes(country)
    ? selectShippingZone(facts.zones, { country, region })
    : null;
  const subtotal = blocked === 'currency' ? 0 : cart.subtotal.amountMinor;
  const available = zone ? listAvailableShippingRates(zone, { region, subtotal }) : [];
  return { blocked, country, region, zone, subtotal, available };
}

/**
 * Prices the live rates a checkout may use (P5-08): the store's shipping apps asked for the
 * cart's weight to the address, through the order dependencies; their backup prices when
 * there is no one to ask.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param facts - The checkout's facts.
 * @param selection - Where the order goes.
 * @returns Each live rate's price, or `null` to hide it, by rate id.
 * @see calculateLiveShippingRates - the shipping module's pricing.
 */
async function calculateCheckoutLiveRates(
  deps: OrderDependencies,
  storeId: string,
  facts: CheckoutFacts,
  selection: CheckoutSelection,
): Promise<ReadonlyMap<string, LiveRatePrice | null>> {
  const { country, region, available } = selectCheckoutDestination(facts, selection);
  const live = available.flatMap((rate) =>
    rate.carrier ? [{ id: rate.id, carrier: rate.carrier }] : [],
  );
  if (live.length === 0) return new Map();
  if (!deps.calculateLiveRates) {
    return new Map(live.map((rate) => [rate.id, describeLiveRateFallback(rate.carrier)]));
  }
  return deps.calculateLiveRates(storeId, live, {
    origin: { country: facts.originCountry, region: null, city: null, postalCode: null },
    destination: { country, region, city: null, postalCode: null },
    itemsWeightGrams: facts.cart.lines.reduce(
      (sum, line) => sum + (line.weightGrams ?? 0) * line.quantity,
      0,
    ),
    currency: facts.currency,
    codAmount: null,
  });
}

/**
 * Works out the checkout from the facts and the shopper's choices: what blocks it, the rates
 * (live ones at their price, P5-08) and ways to pay where the order goes, the chosen ones (the
 * first by default) and the totals.
 *
 * @param facts - The checkout's facts.
 * @param selection - Where, and the choices.
 * @param livePrices - The live rates' prices (`null` hides a rate).
 * @returns The quote, with the zone's rate records for the order.
 */
function describeCheckoutPlan(
  facts: CheckoutFacts,
  selection: CheckoutSelection,
  livePrices: ReadonlyMap<string, LiveRatePrice | null>,
) {
  const { cart, currency } = facts;
  const {
    blocked,
    country,
    zone,
    subtotal,
    available: listed,
  } = selectCheckoutDestination(facts, selection);
  const available = listed.flatMap(
    (candidate): (ShippingRateRecord & { live: boolean | null })[] => {
      if (!candidate.carrier) return [{ ...candidate, live: null }];
      const priced = livePrices.get(candidate.id);
      return priced
        ? [
            {
              ...candidate,
              price: priced.price,
              minDays: priced.minDays ?? candidate.minDays,
              maxDays: priced.maxDays ?? candidate.maxDays,
              live: priced.live,
            },
          ]
        : [];
    },
  );
  const rate = available.find((candidate) => candidate.id === selection.rateId) ?? available[0];
  // A card first, as screen 30 lists it, when the store takes cards (P5-05).
  const payments: CheckoutPayment[] = facts.cardReady ? [{ method: 'card', fee: 0 }] : [];
  if (zone && rate && facts.payment.codEnabled && zone.codEnabled && rate.codAllowed) {
    payments.push({ method: 'cod', fee: zone.codFee });
  }
  if (facts.payment.bankTransfer.enabled) payments.push({ method: 'bank_transfer', fee: 0 });
  const payment =
    payments.find((candidate) => candidate.method === selection.paymentMethod) ?? payments[0];
  const taxRegion = selectTaxRegion(facts.taxes.regions, country);
  const totals =
    rate && payment && blocked === null
      ? calculateOrderTotals({
          subtotal,
          shipping: rate.price,
          codFee: payment.fee,
          taxRateBasisPoints: taxRegion?.rateBasisPoints ?? null,
          pricesIncludeTax: facts.taxes.settings.pricesIncludeTax,
          chargeTaxOnShipping: facts.taxes.settings.chargeTaxOnShipping,
        })
      : null;
  const quote: CheckoutQuote = {
    cart,
    blocked,
    form: {
      contactMethod: facts.settings.contactMethod,
      companyField: facts.settings.companyField,
      postalCodeField: facts.settings.postalCodeField,
      orderNotes: facts.settings.orderNotes,
      codConfirmation: facts.settings.codConfirmation,
      countries: facts.countries,
    },
    currency,
    shipsThere: zone !== null,
    rates: available.map(({ id, name, minDays, maxDays, price }) => ({
      id,
      name,
      minDays,
      maxDays,
      price,
    })),
    rateId: rate?.id ?? null,
    payments,
    paymentMethod: payment?.method ?? null,
    totals,
  };
  return { quote, rate, payment };
}

/**
 * Quotes the checkout: the cart delivered to a country (and governorate), its rates, the ways
 * to pay there and, once both are chosen, the totals. Writes nothing.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param selection - Where, and the choices so far.
 * @param choice - Language and market.
 * @returns The quote.
 * @throws OrderError `NOT_FOUND` for a store that is not public.
 */
export async function calculateCheckoutQuote(
  deps: OrderDependencies,
  storeId: string,
  cartToken: string | null,
  selection: CheckoutSelection,
  choice: ShopperChoice = {},
): Promise<CheckoutQuote> {
  const facts = await readCheckoutFacts(deps, storeId, cartToken, choice);
  const livePrices = await calculateCheckoutLiveRates(deps, storeId, facts, selection);
  return describeCheckoutPlan(facts, selection, livePrices).quote;
}

/**
 * Finds an order of the store by its idempotency key.
 *
 * @param tx - The store's transaction.
 * @param key - The key.
 * @returns The order, if one was placed with it.
 */
async function findOrderByIdempotencyKey(
  tx: TenantTransaction,
  key: string,
): Promise<OrderRow | undefined> {
  const [found] = await tx.select().from(orders).where(eq(orders.idempotencyKey, key));
  return found;
}

/**
 * Answers a placed order to the checkout.
 *
 * @param deps - The dependencies.
 * @param order - The order.
 * @param delivered - Whether its code was delivered just now.
 * @returns The answer.
 */
function describePlacedOrder(
  deps: OrderDependencies,
  order: OrderRow,
  delivered: boolean,
): PlacedOrder {
  return {
    orderId: order.id,
    number: order.number,
    status: order.status,
    trackingToken: createTrackingToken(deps.trackingKey, order.id),
    confirmation:
      order.status === 'unconfirmed'
        ? { recipientMask: maskPhoneNumber(order.phone), delivered }
        : null,
  };
}

/**
 * Places the shopper's order: everything is checked and priced again from the database (never
 * from the form), then in one transaction the store's next number is taken, the counted units
 * are reserved, the order is written with its fixed snapshot, the cart is deleted and
 * `order.placed` is recorded. A cash-on-delivery order the store confirms by code waits
 * (`unconfirmed`) and its code is sent once the order is saved; a transfer waits for its
 * payment. The same idempotency key answers the same order, never a second one.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param cartToken - The cart's token.
 * @param input - The shopper's details and choices, and the page's key.
 * @param choice - Language and market.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`; `VALIDATION` naming the field; `EMPTY_CART`;
 *   `CURRENCY_UNSUPPORTED`; `OUT_OF_STOCK` naming the variant; `SHIPPING_UNAVAILABLE`
 *   (`rateId`); `PAYMENT_UNAVAILABLE` (`paymentMethod`).
 * @see calculateCheckoutQuote - the same plan, shown before.
 */
export async function createOrder(
  deps: OrderDependencies,
  storeId: string,
  cartToken: string | null,
  input: PlaceOrderInput,
  choice: ShopperChoice = {},
): Promise<PlacedOrder> {
  if (!IDEMPOTENCY_KEY.test(input.idempotencyKey)) {
    throw new OrderError('VALIDATION', 'idempotencyKey');
  }
  if (!z.uuid().safeParse(storeId).success) throw new OrderError('NOT_FOUND');
  const signedInCustomerId = input.customerToken
    ? await readCustomerSession(deps.database, storeId, input.customerToken)
    : null;
  const earlier = await runInTenantContext(deps.database, { storeId }, (tx) =>
    findOrderByIdempotencyKey(tx, input.idempotencyKey),
  );
  if (earlier) return describePlacedOrder(deps, earlier, false);
  const facts = await readCheckoutFacts(deps, storeId, cartToken, choice);
  const details = parseCheckoutDetails(input, {
    settings: facts.settings,
    countries: facts.countries,
  });
  const selection = {
    country: details.country,
    region: details.region,
    rateId: input.rateId,
    paymentMethod: input.paymentMethod,
  };
  // The live rates are priced again; within 10 minutes the app's answer is the one shown.
  const livePrices = await calculateCheckoutLiveRates(deps, storeId, facts, selection);
  const { quote, rate, payment } = describeCheckoutPlan(facts, selection, livePrices);
  if (quote.blocked === 'currency') throw new OrderError('CURRENCY_UNSUPPORTED');
  if (quote.blocked === 'emptyCart') throw new OrderError('EMPTY_CART');
  if (quote.blocked === 'soldOut') {
    const soldOut = facts.cart.lines.find((line) => line.lineTotal === null);
    throw new OrderError('OUT_OF_STOCK', soldOut?.variantId);
  }
  if (rate?.id !== input.rateId) throw new OrderError('SHIPPING_UNAVAILABLE', 'rateId');
  if (payment?.method !== input.paymentMethod || !quote.totals) {
    throw new OrderError('PAYMENT_UNAVAILABLE', 'paymentMethod');
  }
  const totals = quote.totals;
  const awaitsCode = payment.method === 'cod' && facts.settings.codConfirmation;
  // A transfer and a card wait for their payment (a card for 30 minutes, P5-05).
  const status: OrderStatus =
    payment.method === 'bank_transfer' || payment.method === 'card'
      ? 'awaiting_payment'
      : awaitsCode
        ? 'unconfirmed'
        : 'confirmed';
  const orderId = randomUUID();
  const lines = facts.cart.lines;
  let placed: OrderRow;
  try {
    placed = await runInTenantContext(
      deps.database,
      { storeId, accountId: facts.accountId },
      async (tx) => {
        const [counter] = await tx
          .insert(storeOrderCounters)
          .values({ storeId, lastNumber: FIRST_ORDER_NUMBER })
          .onConflictDoUpdate({
            target: storeOrderCounters.storeId,
            set: { lastNumber: sql`${storeOrderCounters.lastNumber} + 1` },
          })
          .returning({ lastNumber: storeOrderCounters.lastNumber });
        if (!counter) throw new Error('No order number was taken.');
        // Before verification, 50 orders a month (P5-03): counted after the counter's lock, so
        // two orders at once cannot both take the last one.
        const now = new Date();
        const monthlyLimit = await readStoreOrderLimit(tx, now);
        const ordersThisMonth = monthlyLimit === null ? 0 : await countOrdersSince(tx, now);
        if (monthlyLimit !== null && ordersThisMonth >= monthlyLimit) {
          throw new OrderError('ORDER_LIMIT_REACHED');
        }
        const reservations = await reserveOrderStock(
          tx,
          storeId,
          lines
            .filter((line) => line.countsStock)
            .map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
        );
        const shippingAddress = {
          firstName: details.firstName,
          lastName: details.lastName,
          company: details.company,
          address1: details.address1,
          address2: details.address2,
          city: details.city,
          region: details.region,
          postalCode: details.postalCode,
          country: details.country,
          phone: details.phone,
        };
        const locale = choice.locale === 'en' ? 'en' : 'ar';
        // The order joins the signed-in shopper's customer (P4-08c), else its phone's, or a
        // new one (P4-08).
        const customerId = await findOrCreateOrderCustomer(tx, storeId, {
          signedInCustomerId,
          phone: details.phone,
          email: details.email,
          firstName: details.firstName,
          lastName: details.lastName,
          marketingConsent: details.marketingConsent,
          locale,
          address: shippingAddress,
        });
        const [order] = await tx
          .insert(orders)
          .values({
            id: orderId,
            storeId,
            customerId,
            number: counter.lastNumber,
            idempotencyKey: input.idempotencyKey,
            status,
            paymentMethod: payment.method,
            currency: facts.currency,
            ...totals,
            email: details.email,
            phone: details.phone,
            shippingAddress,
            shippingRate: {
              rateId: rate.id,
              name: rate.name,
              minDays: rate.minDays,
              maxDays: rate.maxDays,
              ...(rate.carrier && rate.live !== null
                ? {
                    carrier: {
                      appId: rate.carrier.appId,
                      service: rate.carrier.service,
                      live: rate.live,
                    },
                  }
                : {}),
            },
            note: details.note,
            marketingConsent: details.marketingConsent,
            locale,
            trackingTokenHash: hashTrackingToken(createTrackingToken(deps.trackingKey, orderId)),
            confirmedAt: status === 'confirmed' ? new Date() : null,
          })
          .returning();
        if (!order) throw new Error('The order was not saved.');
        await applyCustomerOrderTotals(tx, customerId, {
          orders: 1,
          spent: order.total,
          orderedAt: order.createdAt,
        });
        const saved = await tx
          .insert(orderLines)
          .values(
            lines.map((line, position) => ({
              orderId,
              storeId,
              variantId: line.variantId,
              productTitle: line.productTitle,
              variantTitle: line.title === '' ? null : line.title,
              countsStock: line.countsStock,
              quantity: line.quantity,
              unitPrice: line.price.amount.amountMinor,
              lineTotal: line.lineTotal?.amountMinor ?? 0,
              position,
            })),
          )
          .returning({ id: orderLines.id, variantId: orderLines.variantId });
        const lineIds = new Map(saved.map((line) => [line.variantId, line.id]));
        if (reservations.length > 0) {
          await tx.insert(orderAllocations).values(
            reservations.map((held) => ({
              orderLineId: lineIds.get(held.variantId) ?? '',
              storeId,
              locationId: held.locationId,
              quantity: held.quantity,
            })),
          );
        }
        if (cartToken) {
          await applyCartCheckoutOrder(tx, cartToken, {
            id: orderId,
            number: order.number,
            total: order.total,
          });
          await deleteCartByToken(tx, cartToken);
        }
        await recordOrderEvent(tx, {
          orderId,
          storeId,
          kind: 'placed',
          actor: { type: 'shopper' },
        });
        await recordOutboxEvent(tx, storeId, {
          kind: 'order.placed',
          payload: { orderId, number: order.number, status, paymentMethod: payment.method },
        });
        // The team hears of the limit at 40 orders and when it is reached (P5-03).
        const placedThisMonth = ordersThisMonth + 1;
        if (
          monthlyLimit !== null &&
          (placedThisMonth === VERIFICATION_LIMITS.warningOrders ||
            placedThisMonth === monthlyLimit)
        ) {
          await recordOutboxEvent(tx, storeId, {
            kind: 'store.orderLimitNear',
            payload: { count: placedThisMonth, limit: monthlyLimit },
          });
        }
        return order;
      },
    );
  } catch (error) {
    if (error instanceof InventoryError && error.code === 'INSUFFICIENT_STOCK') {
      throw new OrderError('OUT_OF_STOCK', error.field);
    }
    if (isUniqueViolation(error, 'orders_store_idempotency_unique')) {
      const same = await runInTenantContext(deps.database, { storeId }, (tx) =>
        findOrderByIdempotencyKey(tx, input.idempotencyKey),
      );
      if (same) return describePlacedOrder(deps, same, false);
    }
    throw error;
  }
  let delivered = false;
  if (awaitsCode) {
    delivered = await sendNewConfirmationCode(deps, placed, 'whatsapp').then(
      () => true,
      () => false,
    );
  }
  return describePlacedOrder(deps, placed, delivered);
}

/**
 * Makes and sends a new code for an order waiting for one, at most once a minute and five
 * times an hour to the number. The row is locked while the message goes, so two requests at
 * once cannot both send; when nothing is delivered, nothing changes.
 *
 * @param deps - The dependencies.
 * @param order - The order.
 * @param first - The channel to try first: WhatsApp then SMS, or SMS alone.
 * @returns Where it went, and when another may be asked for.
 * @throws OrderError `TOO_SOON`, `LIMIT_REACHED`, `SEND_FAILED`.
 */
async function sendNewConfirmationCode(
  deps: OrderDependencies,
  order: OrderRow,
  first: 'whatsapp' | 'sms',
): Promise<ConfirmationCodeSent> {
  return runInTenantContext(deps.database, { storeId: order.storeId }, async (tx) => {
    const [current] = await tx
      .select()
      .from(orderConfirmationCodes)
      .where(eq(orderConfirmationCodes.orderId, order.id))
      .for('update');
    const now = new Date();
    if (current && now.getTime() - current.sentAt.getTime() < CODE_RESEND_SECONDS * 1000) {
      throw new OrderError('TOO_SOON');
    }
    const code = createConfirmationCode();
    const locale = order.locale;
    let result;
    try {
      result = await sendNotification(
        { client: deps.database, channels: deps.channels },
        {
          storeId: order.storeId,
          purpose: 'codConfirmation',
          recipient: { phone: order.phone },
          channels: first === 'sms' ? ['sms'] : ['whatsapp', 'sms'],
          message: {
            locale,
            text:
              locale === 'ar'
                ? `رمز تأكيد طلبك ${String(order.number)}: ${code}`
                : `Your order ${String(order.number)} confirmation code: ${code}`,
            whatsappTemplate: { name: 'cod_code', language: locale, code },
          },
          limit: { count: CODE_SENDS_PER_HOUR, minutes: 60 },
        },
      );
    } catch (error) {
      if (error instanceof NotificationLimitError) throw new OrderError('LIMIT_REACHED');
      if (error instanceof NotificationSendError) throw new OrderError('SEND_FAILED');
      throw error;
    }
    const values = {
      codeHash: hashConfirmationCode(deps.codeKey, order.id, code),
      attempts: 0,
      sentAt: now,
      expiresAt: new Date(now.getTime() + CODE_LIFETIME_MINUTES * 60_000),
      channel: result.channel,
    };
    await tx
      .insert(orderConfirmationCodes)
      .values({ orderId: order.id, storeId: order.storeId, ...values })
      .onConflictDoUpdate({ target: orderConfirmationCodes.orderId, set: values });
    return {
      channel: result.channel,
      recipientMask: maskPhoneNumber(order.phone),
      resendAt: new Date(now.getTime() + CODE_RESEND_SECONDS * 1000),
    };
  });
}

/**
 * Finds a store's order by its tracking token.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param token - The token from the order's link.
 * @returns The order.
 * @throws OrderError `NOT_FOUND` for a token of no order of this store.
 */
async function requireOrderByTrackingToken(
  deps: Pick<OrderDependencies, 'database'>,
  storeId: string,
  token: string,
): Promise<OrderRow> {
  if (!TRACKING_TOKEN.test(token) || !z.uuid().safeParse(storeId).success) {
    throw new OrderError('NOT_FOUND');
  }
  const [found] = await runInTenantContext(deps.database, { storeId }, (tx) =>
    tx
      .select()
      .from(orders)
      .where(eq(orders.trackingTokenHash, hashTrackingToken(token))),
  );
  if (!found) throw new OrderError('NOT_FOUND');
  return found;
}

/**
 * Finds the order a tracking token opens, for the checkout's card payment (P5-05): the
 * shopper's link is their only key to the order.
 *
 * @param deps - The database.
 * @param storeId - The store.
 * @param token - The token from the order's link.
 * @returns The order's id.
 * @throws OrderError `NOT_FOUND` for a token of no order of this store.
 */
export async function findOrderIdByTrackingToken(
  deps: Pick<OrderDependencies, 'database'>,
  storeId: string,
  token: string,
): Promise<string> {
  return (await requireOrderByTrackingToken(deps, storeId, token)).id;
}

/**
 * Moves a card order still waiting for its payment to cash on delivery (screen 146's other
 * way to pay): the same order, its stock still held, with the zone's fee and the tax again,
 * and a code to confirm it when the store asks for one. A card payment that still lands
 * afterwards finds no card order and goes back (`payment.refundDue`).
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param token - The order's tracking token.
 * @returns Where the code went, if one was sent.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE` (not a card order waiting for its
 *   payment), `PAYMENT_UNAVAILABLE` (no cash on delivery where it goes).
 * @see applyCardPaymentToOrder - a late card payment.
 */
export async function moveOrderToCashOnDelivery(
  deps: OrderDependencies,
  storeId: string,
  token: string,
): Promise<{ readonly codeSent: boolean }> {
  const found = await requireOrderByTrackingToken(deps, storeId, token);
  const [settings, payment, zones, taxes] = await Promise.all([
    readShopperCheckoutSettings(deps.database, storeId),
    readShopperPaymentSettings(deps, storeId),
    readCheckoutShippingZones(deps.database, storeId),
    readShopperTaxes(deps.database, storeId),
  ]);
  const switched = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, found.id)).for('update');
    if (
      order?.paymentMethod !== 'card' ||
      order.status !== 'awaiting_payment' ||
      order.paymentStatus !== 'pending'
    ) {
      throw new OrderError('INVALID_STATE');
    }
    const { country, region } = order.shippingAddress;
    const zone = selectShippingZone(zones, { country, region });
    const rate = zone?.rates.find((candidate) => candidate.id === order.shippingRate.rateId);
    if (!payment.codEnabled || !zone?.codEnabled || !rate?.codAllowed) {
      throw new OrderError('PAYMENT_UNAVAILABLE', 'paymentMethod');
    }
    const totals = calculateOrderTotals({
      subtotal: order.subtotal,
      shipping: order.shipping,
      codFee: zone.codFee,
      taxRateBasisPoints: selectTaxRegion(taxes.regions, country)?.rateBasisPoints ?? null,
      pricesIncludeTax: taxes.settings.pricesIncludeTax,
      chargeTaxOnShipping: taxes.settings.chargeTaxOnShipping,
    });
    const status: OrderStatus = settings.codConfirmation ? 'unconfirmed' : 'confirmed';
    const [updated] = await tx
      .update(orders)
      .set({
        paymentMethod: 'cod',
        status,
        ...totals,
        confirmedAt: status === 'confirmed' ? new Date() : null,
      })
      .where(eq(orders.id, order.id))
      .returning();
    if (!updated) throw new OrderError('NOT_FOUND');
    if (order.customerId) {
      await applyCustomerOrderTotals(tx, order.customerId, {
        orders: 0,
        spent: updated.total - order.total,
      });
    }
    await recordOrderEvent(tx, {
      orderId: order.id,
      storeId,
      kind: 'switchedToCod',
      actor: { type: 'shopper' },
    });
    return updated;
  });
  if (switched.status !== 'unconfirmed') return { codeSent: false };
  const codeSent = await sendNewConfirmationCode(deps, switched, 'whatsapp').then(
    () => true,
    () => false,
  );
  return { codeSent };
}

/**
 * Sends a new cash-on-delivery code for an order waiting for one (screen 148's "Resend code"
 * and "Send by SMS instead").
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param token - The order's tracking token.
 * @param first - WhatsApp then SMS, or SMS alone.
 * @returns Where it went, and when another may be asked for.
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE` (no code is awaited), `TOO_SOON`,
 *   `LIMIT_REACHED`, `SEND_FAILED`.
 */
export async function sendOrderConfirmationCode(
  deps: OrderDependencies,
  storeId: string,
  token: string,
  first: 'whatsapp' | 'sms' = 'whatsapp',
): Promise<ConfirmationCodeSent> {
  const order = await requireOrderByTrackingToken(deps, storeId, token);
  if (order.status !== 'unconfirmed') throw new OrderError('INVALID_STATE');
  return sendNewConfirmationCode(deps, order, first);
}

/**
 * Confirms a cash-on-delivery order with its code, compared in constant time. Five wrong
 * tries lock the code; it lasts ten minutes; a new one starts afresh. An order already
 * confirmed answers as confirmed.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param token - The order's tracking token.
 * @param code - The typed code.
 * @returns The order's status (`confirmed`).
 * @throws OrderError `NOT_FOUND`, `INVALID_STATE` (cancelled), `CODE_INVALID`,
 *   `CODE_EXPIRED` (none sent, or too old), `CODE_LOCKED`.
 */
export async function confirmOrderWithCode(
  deps: OrderDependencies,
  storeId: string,
  token: string,
  code: string,
): Promise<OrderStatus> {
  const order = await requireOrderByTrackingToken(deps, storeId, token);
  if (order.status === 'confirmed') return 'confirmed';
  if (order.status !== 'unconfirmed') throw new OrderError('INVALID_STATE');
  const outcome = await runInTenantContext(deps.database, { storeId }, async (tx) => {
    const [current] = await tx
      .select()
      .from(orderConfirmationCodes)
      .where(eq(orderConfirmationCodes.orderId, order.id))
      .for('update');
    if (!current || current.expiresAt.getTime() <= Date.now()) return 'CODE_EXPIRED' as const;
    if (current.attempts >= MAX_CODE_ATTEMPTS) return 'CODE_LOCKED' as const;
    if (!isConfirmationCodeMatch(deps.codeKey, order.id, code, current.codeHash)) {
      await tx
        .update(orderConfirmationCodes)
        .set({ attempts: current.attempts + 1 })
        .where(eq(orderConfirmationCodes.orderId, order.id));
      return current.attempts + 1 >= MAX_CODE_ATTEMPTS
        ? ('CODE_LOCKED' as const)
        : ('CODE_INVALID' as const);
    }
    const [confirmed] = await tx
      .update(orders)
      .set({ status: 'confirmed', confirmedAt: new Date() })
      .where(and(eq(orders.id, order.id), eq(orders.status, 'unconfirmed')))
      .returning({ id: orders.id });
    await tx.delete(orderConfirmationCodes).where(eq(orderConfirmationCodes.orderId, order.id));
    if (confirmed) {
      await recordOrderEvent(tx, {
        orderId: order.id,
        storeId,
        kind: 'confirmedByCode',
        actor: { type: 'shopper' },
      });
      await recordOutboxEvent(tx, storeId, {
        kind: 'order.confirmed',
        payload: { orderId: order.id, number: order.number },
      });
    }
    return 'confirmed' as const;
  });
  if (outcome !== 'confirmed') throw new OrderError(outcome);
  return outcome;
}

/**
 * Reads an order for its page (screen 31) by its tracking token: its amounts, address and
 * lines as sold, the transfer's whole details while it waits for its payment, and where its
 * code went while it waits for one.
 *
 * @param deps - The dependencies.
 * @param storeId - The store.
 * @param token - The order's tracking token.
 * @returns The order.
 * @throws OrderError `NOT_FOUND`.
 */
export async function readOrderByTrackingToken(
  deps: OrderDependencies,
  storeId: string,
  token: string,
): Promise<OrderView> {
  const order = await requireOrderByTrackingToken(deps, storeId, token);
  const [lines, codes] = await runInTenantContext(deps.database, { storeId }, async (tx) => [
    await tx
      .select()
      .from(orderLines)
      .where(eq(orderLines.orderId, order.id))
      .orderBy(asc(orderLines.position)),
    await tx
      .select({ sentAt: orderConfirmationCodes.sentAt })
      .from(orderConfirmationCodes)
      .where(eq(orderConfirmationCodes.orderId, order.id)),
  ]);
  const awaitsPayment =
    order.paymentMethod === 'bank_transfer' && order.status === 'awaiting_payment';
  const payment = awaitsPayment ? await readShopperPaymentSettings(deps, storeId, true) : null;
  const sentAt = codes[0]?.sentAt;
  return {
    number: order.number,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    totals: describeOrderTotals(order),
    email: order.email,
    shippingAddress: order.shippingAddress,
    shippingRate: order.shippingRate,
    note: order.note,
    lines: lines.map((line) => ({
      productTitle: line.productTitle,
      variantTitle: line.variantTitle,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineTotal: line.lineTotal,
    })),
    createdAt: order.createdAt,
    confirmedAt: order.confirmedAt,
    bankTransfer: payment
      ? {
          bankName: payment.bankTransfer.bankName,
          accountHolder: payment.bankTransfer.accountHolder,
          iban: payment.iban,
          cliqAlias: payment.bankTransfer.cliqAlias,
          cancelAfterDays: payment.bankTransfer.cancelAfterDays,
        }
      : null,
    confirmation:
      order.status === 'unconfirmed'
        ? {
            recipientMask: maskPhoneNumber(order.phone),
            resendAt: sentAt ? new Date(sentAt.getTime() + CODE_RESEND_SECONDS * 1000) : new Date(),
          }
        : null,
  };
}
