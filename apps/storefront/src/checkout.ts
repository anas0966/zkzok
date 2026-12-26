/**
 * The storefront's checkout and order pages (P4-05; screens 30, 232–233, 148, 31): the
 * checkout form, which works without JavaScript (its "update" button prices the choices
 * again, its "place order" button orders), the order's page by its tracking token, and the
 * forms that confirm a cash-on-delivery order with its code or ask for a new one. Every
 * amount comes from the platform; these pages are never kept in the page cache.
 * @module storefront
 */
import type { PricedCart } from '@zkzok/core/cart';
import type { CheckoutQuote, PaymentMethod, PlaceOrderInput } from '@zkzok/core/orders';
import { readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import type { CartApiClient } from './cart-api.ts';
import {
  describeCardPaymentForTheme,
  handleCardPaymentAction,
  isOrderAwaitingCard,
  waitForCardPaymentResult,
} from './card-payment.ts';
import {
  CART_COOKIE,
  buildCartCookies,
  describeCartForTheme,
  describeRateDays,
  describeThemeDestinations,
  readCartShopper,
} from './cart.ts';
import type { OwnCustomerJson } from './account-api.ts';
import type { CheckoutApiClient, CheckoutRefusal, OrderViewJson } from './checkout-api.ts';
import type { PlatformStore } from './platform-api.ts';
import type { OrderAction } from './routes.ts';
import type { Theme } from './theme.ts';

/** The form's fields, as the checkout page names them. */
const CHECKOUT_FIELDS = [
  'email',
  'phone',
  'first_name',
  'last_name',
  'company',
  'address1',
  'address2',
  'city',
  'region',
  'postal_code',
  'country',
  'note',
] as const;
type CheckoutField = (typeof CHECKOUT_FIELDS)[number];

/** The service's field names, by the form's. */
const SERVICE_FIELDS: Readonly<Record<string, CheckoutField>> = {
  firstName: 'first_name',
  lastName: 'last_name',
  postalCode: 'postal_code',
};

/** The notices an order page shows, by its `notice` query value. */
const ORDER_NOTICES = [
  'confirmed',
  'code_sent',
  'code_invalid',
  'code_expired',
  'code_locked',
  'too_soon',
  'limit_reached',
  'send_failed',
  'rate_limited',
  'invalid_state',
  // A card order (P5-05): paid on delivery instead, or not; the card could not start.
  'switched_cod',
  'payment_unavailable',
  'unavailable',
] as const;
type OrderNotice = (typeof ORDER_NOTICES)[number];

/** An amount as the theme's `money` filter takes it. */
interface ThemeMoney {
  readonly amountMinor: number;
  readonly currency: string;
}

/** What the checkout and order pages need. */
export interface CheckoutContext {
  readonly request: Request;
  readonly locale: SupportedLocale;
  /** `''` for the store's default language, `/en` otherwise. */
  readonly prefix: string;
  readonly store: PlatformStore;
  readonly cartApi: CartApiClient;
  readonly checkoutApi: CheckoutApiClient;
  readonly theme: Theme;
  readonly secure: boolean;
  /** The signed-in shopper, if any (P4-08c): their default address fills the form. */
  readonly readSignedInCustomer?: () => Promise<OwnCustomerJson | null>;
  /** The signed-in shopper's session token, if any: their order joins their account. */
  readonly customerToken?: string | undefined;
}

/** What a checkout or order request led to: another page, or this one with its objects. */
export type CheckoutResult =
  | { readonly kind: 'redirect'; readonly location: string; readonly cookies: readonly string[] }
  | {
      readonly kind: 'page';
      readonly status: number;
      readonly objects: Readonly<Record<string, unknown>>;
      readonly cartCount: number | null;
      /** Origins the page frames: a card order's payment fields (P5-05). */
      readonly frameSources?: readonly string[];
    }
  /** A card order's payment state, for its page's island (P5-05). */
  | { readonly kind: 'json'; readonly status: number; readonly body: unknown };

/**
 * Tells whether a path is the checkout's or an order's (`/checkout`, `/en/orders/<token>`,
 * `/orders/<token>/confirm`), which the page cache never keeps.
 *
 * @param pathname - The request's path.
 * @returns Whether it is.
 */
export function isCheckoutPath(pathname: string): boolean {
  return /^(?:\/[a-z]{2})?\/(?:checkout|orders\/[\w-]{43}(?:\/(?:confirm|code|pay|payment|cash-on-delivery))?)\/?$/u.test(
    pathname,
  );
}

/**
 * Reads a form's text value, trimmed and cut to a length, or empty for a file or a missing
 * field.
 *
 * @param form - The form.
 * @param name - The field.
 * @param max - The longest kept.
 * @returns The text.
 */
function readFormValue(form: FormData, name: string, max = 500): string {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Describes the checkout for the theme (`checkout`): the form's values and fields, the
 * countries and governorates, the rates and ways to pay with the chosen ones, the cart's
 * lines and the totals, and what blocks or refused the order.
 *
 * @param context - The page's language, prefix and theme.
 * @param quote - The platform's quote.
 * @param values - The form's values.
 * @param key - The page's idempotency key.
 * @param error - The order's refusal, if any.
 * @returns The `checkout` object.
 */
function describeCheckoutForTheme(
  context: Pick<CheckoutContext, 'locale' | 'prefix' | 'theme'>,
  quote: CheckoutQuote,
  values: Readonly<Record<CheckoutField, string>> & { readonly marketing: boolean },
  key: string,
  error: { readonly code: CheckoutRefusal; readonly field: string | null } | null,
) {
  const { locale, theme } = context;
  const buildMoney = (amountMinor: number): ThemeMoney => ({
    amountMinor,
    currency: quote.currency,
  });
  const cart = describeCartForTheme(quote.cart, context.prefix);
  const destinations = describeThemeDestinations(locale, quote.form.countries, {
    country: values.country,
    region: values.region === '' ? null : values.region,
  });
  return {
    key,
    values,
    countries: destinations,
    regions: destinations.find((country) => country.selected)?.regions ?? [],
    fields: {
      email: quote.form.contactMethod === 'email' ? 'required' : 'optional',
      company: quote.form.companyField,
      postal_code: quote.form.postalCodeField,
      note: quote.form.orderNotes,
    },
    ships_there: quote.shipsThere,
    rates: quote.rates.map((rate) => ({
      id: rate.id,
      name: rate.name,
      days: describeRateDays(theme, locale, rate),
      price: buildMoney(rate.price),
      free: rate.price === 0,
      selected: rate.id === quote.rateId,
    })),
    payments: quote.payments.map((payment) => ({
      method: payment.method,
      fee: payment.fee > 0 ? buildMoney(payment.fee) : null,
      selected: payment.method === quote.paymentMethod,
    })),
    cod_confirmation: quote.form.codConfirmation,
    lines: cart.lines,
    item_count: cart.item_count,
    subtotal: cart.subtotal,
    totals: quote.totals
      ? {
          shipping: buildMoney(quote.totals.shipping),
          shipping_free: quote.totals.shipping === 0,
          cod_fee: quote.totals.codFee > 0 ? buildMoney(quote.totals.codFee) : null,
          tax: quote.totals.tax > 0 ? buildMoney(quote.totals.tax) : null,
          tax_included: quote.totals.taxIncluded,
          total: buildMoney(quote.totals.total),
        }
      : null,
    blocked: quote.blocked,
    error,
  };
}

/**
 * Reads the checkout form's values, or the defaults on a first visit: the shopper's market's
 * country when the store sells there in its own currency.
 *
 * @param form - The posted form, or `null` on a first visit.
 * @param store - The store (the shopper's market).
 * @param customer - The signed-in shopper, whose saved details fill a first visit.
 * @returns The values.
 */
function readCheckoutValues(
  form: FormData | null,
  store: PlatformStore,
  customer: OwnCustomerJson | null = null,
): Readonly<Record<CheckoutField, string>> & { readonly marketing: boolean } {
  if (!form && customer) return readSavedCheckoutValues(customer, store);
  const values = Object.fromEntries(
    CHECKOUT_FIELDS.map((field) => [field, form ? readFormValue(form, field) : '']),
  ) as Record<CheckoutField, string>;
  values.country = (values.country || store.market.country).toUpperCase().slice(0, 2);
  values.region = values.region.toUpperCase();
  return { ...values, marketing: form?.get('marketing') === 'on' };
}

/**
 * Reads a signed-in shopper's saved details as the checkout's first values (P4-08c): their
 * email, phone and name, and their default address (or the first one).
 *
 * @param customer - The shopper.
 * @param store - The store (the shopper's market, without an address).
 * @returns The values.
 */
function readSavedCheckoutValues(
  customer: OwnCustomerJson,
  store: PlatformStore,
): Readonly<Record<CheckoutField, string>> & { readonly marketing: boolean } {
  const address = (customer.addresses.find((entry) => entry.isDefault) ?? customer.addresses[0])
    ?.address;
  return {
    email: customer.email ?? '',
    ...readSavedAddressValues(address, customer, store.market.country),
    note: '',
    marketing: customer.marketingConsent,
  };
}

/**
 * Handles the checkout page: shows the form priced for its choices, prices it again on
 * "update", or places the order on "place order" and goes to the order's page. A refusal
 * shows the form again, saying why and on which field.
 *
 * @param context - The request, language, store, clients and theme.
 * @returns The order's page to go to, or the checkout page's objects.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 */
export async function handleCheckoutRequest(context: CheckoutContext): Promise<CheckoutResult> {
  const { request, store, checkoutApi } = context;
  const shopper = readCartShopper(request, context.locale, store);
  const form =
    request.method === 'POST' ? await request.formData().catch(() => new FormData()) : null;
  const customer = context.readSignedInCustomer ? await context.readSignedInCustomer() : null;
  const values = readCheckoutValues(form, store, customer);
  const postedKey = form ? readFormValue(form, 'key', 64) : '';
  const key = /^[\w-]{16,64}$/u.test(postedKey) ? postedKey : crypto.randomUUID();
  const rateId = form ? readFormValue(form, 'rate_id', 64) : '';
  const paymentText = form ? readFormValue(form, 'payment_method', 20) : '';
  // The platform checks the way to pay; a text that names none is only not preselected.
  const paymentMethod: PaymentMethod | null =
    paymentText === 'cod' || paymentText === 'bank_transfer' || paymentText === 'card'
      ? paymentText
      : null;
  let error: { code: CheckoutRefusal; field: string | null } | null = null;
  if (form?.get('intent') === 'place') {
    const input: PlaceOrderInput = {
      idempotencyKey: key,
      email: values.email || null,
      ...buildAddressInput(values),
      phone: values.phone,
      note: values.note || null,
      marketingConsent: values.marketing,
      rateId,
      paymentMethod: paymentText as PaymentMethod,
    };
    const answer = await checkoutApi.createOrder(store.id, shopper, input, context.customerToken);
    if ('ok' in answer) {
      return {
        kind: 'redirect',
        location: `${context.prefix}/orders/${answer.ok.trackingToken}`,
        cookies: [
          `${CART_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${context.secure ? '; Secure' : ''}`,
          ...buildCartCookies(null, 0, context.secure).slice(-1),
        ],
      };
    }
    const field = answer.field ? (SERVICE_FIELDS[answer.field] ?? answer.field) : null;
    // Only the form's own fields are named (an out-of-stock refusal names a variant).
    error = {
      code: answer.refused,
      field: CHECKOUT_FIELDS.includes(field as CheckoutField) ? field : null,
    };
  }
  // A form sent with a contact keeps it with the cart, for its reminder (P4-10); a failure
  // to keep it never stops the checkout.
  if (form && shopper.token && (values.email || values.phone)) {
    await context.cartApi
      .saveCheckoutContact(store.id, shopper, {
        email: values.email || null,
        phone: values.phone || null,
        firstName: values.first_name,
        lastName: values.last_name,
      })
      .catch(() => false);
  }
  const quote = await checkoutApi.quoteCheckout(store.id, shopper, {
    country: values.country,
    region: values.region || null,
    rateId: rateId || null,
    paymentMethod,
  });
  if (!quote) return { kind: 'page', status: 404, objects: {}, cartCount: null };
  if (quote.cart.lines.length === 0) {
    return { kind: 'redirect', location: `${context.prefix}/cart`, cookies: [] };
  }
  return {
    kind: 'page',
    status: error ? 422 : 200,
    objects: {
      checkout: {
        ...describeCheckoutForTheme(context, quote, values, key, error),
        // Who is signed in, or where to sign in and come back (P4-08c).
        customer_name: customer
          ? ([
              `${customer.firstName} ${customer.lastName}`.trim(),
              customer.email,
              customer.phone,
            ].find(Boolean) ?? null)
          : null,
        login_url: `${context.prefix}/account/login?return_to=${encodeURIComponent(`${context.prefix}/checkout`)}`,
      },
    },
    cartCount: quote.cart.itemCount,
  };
}

/** An address's fields as the store's forms name them (checkout, account). */
export interface AddressFormValues {
  readonly first_name: string;
  readonly last_name: string;
  readonly company: string;
  readonly address1: string;
  readonly address2: string;
  readonly city: string;
  readonly region: string;
  readonly postal_code: string;
  readonly country: string;
  readonly phone: string;
}

/** An address as the platform takes it, without its phone. */
export interface AddressInput {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string | null;
  readonly address1: string;
  readonly address2: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly country: string;
}

/** An order's amounts as the theme's `order-totals` snippet reads them. */
export interface ThemeOrderTotals {
  readonly subtotal: ThemeMoney;
  readonly shipping: ThemeMoney;
  readonly shipping_free: boolean;
  readonly cod_fee: ThemeMoney | null;
  readonly tax: ThemeMoney | null;
  readonly tax_included: boolean;
  readonly total: ThemeMoney;
}

/** A saved address, as the account reads it. */
type SavedAddress = OwnCustomerJson['addresses'][number]['address'];

/**
 * Reads a saved address as a form's first values, or a new one's (the shopper's name and
 * phone, a country) without one. Shared by the checkout and the account's address form.
 *
 * @param address - The saved address, if any.
 * @param customer - The shopper, for a new address's name and phone.
 * @param country - A new address's country.
 * @returns The form's values.
 */
export function readSavedAddressValues(
  address: SavedAddress | undefined,
  customer: Pick<OwnCustomerJson, 'firstName' | 'lastName' | 'phone'>,
  country: string,
): AddressFormValues {
  return {
    first_name: address?.firstName ?? customer.firstName,
    last_name: address?.lastName ?? customer.lastName,
    company: address?.company ?? '',
    address1: address?.address1 ?? '',
    address2: address?.address2 ?? '',
    city: address?.city ?? '',
    region: address?.region ?? '',
    postal_code: address?.postalCode ?? '',
    country: address?.country ?? country,
    phone: address?.phone ?? customer.phone ?? '',
  };
}

/**
 * Turns a form's address fields into what the platform takes (an order's, a saved address):
 * empty optional fields as `null`.
 *
 * @param values - The form's values.
 * @returns The address.
 */
export function buildAddressInput(values: Omit<AddressFormValues, 'phone'>): AddressInput {
  return {
    firstName: values.first_name,
    lastName: values.last_name,
    company: values.company || null,
    address1: values.address1,
    address2: values.address2 || null,
    city: values.city,
    region: values.region || null,
    postalCode: values.postal_code || null,
    country: values.country,
  };
}

/**
 * Describes an order's amounts for the theme's `order-totals` snippet (an order's page, the
 * account's order).
 *
 * @param totals - The amounts.
 * @param currency - Their currency.
 * @returns The totals.
 */
export function describeOrderTotalsForTheme(
  totals: OrderViewJson['totals'],
  currency: string,
): ThemeOrderTotals {
  const buildMoney = (amountMinor: number): ThemeMoney => ({ amountMinor, currency });
  return {
    subtotal: buildMoney(totals.subtotal),
    shipping: buildMoney(totals.shipping),
    shipping_free: totals.shipping === 0,
    cod_fee: totals.codFee > 0 ? buildMoney(totals.codFee) : null,
    tax: totals.tax > 0 ? buildMoney(totals.tax) : null,
    tax_included: totals.taxIncluded,
    total: buildMoney(totals.total),
  };
}

/** An address as the theme's `address` snippet reads it. */
export interface ThemeAddress {
  readonly name: string;
  readonly company: string | null;
  readonly lines: readonly string[];
  readonly city: string;
  readonly country: string;
  readonly phone: string | null;
}

/**
 * Describes an address for the theme, as a block reads it: the name, company, street lines,
 * the city with its governorate and postal code, the country, and the phone. Shared by an
 * order's page and the shopper's account (P4-08c).
 *
 * @param locale - The page's language.
 * @param address - The address.
 * @returns The address's lines.
 */
export function describeAddressForTheme(
  locale: SupportedLocale,
  address: Pick<
    OrderViewJson['shippingAddress'],
    | 'firstName'
    | 'lastName'
    | 'company'
    | 'address1'
    | 'address2'
    | 'city'
    | 'region'
    | 'postalCode'
    | 'country'
  > & { readonly phone: string | null },
): ThemeAddress {
  return {
    name: `${address.firstName} ${address.lastName}`.trim(),
    company: address.company,
    lines: [address.address1, address.address2].filter((line): line is string => Boolean(line)),
    city: [
      address.city,
      address.region ? (readRegionName(address.region, locale) ?? address.region) : null,
      address.postalCode,
    ]
      .filter(Boolean)
      .join(locale === 'ar' ? '، ' : ', '),
    country: formatRegionName(locale, address.country),
    phone: address.phone,
  };
}

/**
 * Describes an order for its page (`order`): its number and status, its steps, lines,
 * amounts, address and rate, the transfer's details while it waits for its payment, and its
 * code's state while it waits for one.
 *
 * @param context - The page's language, prefix and theme.
 * @param order - The order.
 * @param token - Its tracking token, for its forms.
 * @param now - The current time.
 * @returns The `order` object.
 * @see describeAddressForTheme - its address.
 */
function describeOrderForTheme(
  context: Pick<CheckoutContext, 'locale' | 'prefix' | 'theme'>,
  order: OrderViewJson,
  token: string,
  now: Date,
) {
  const { locale } = context;
  const buildMoney = (amountMinor: number): ThemeMoney => ({
    amountMinor,
    currency: order.currency,
  });
  const address = order.shippingAddress;
  const resendAt = order.confirmation ? new Date(order.confirmation.resendAt) : null;
  return {
    number: order.number,
    status: order.status,
    first_name: address.firstName,
    item_count: order.lines.reduce((count, line) => count + line.quantity, 0),
    payment_method: order.paymentMethod,
    email: order.email,
    created_at: order.createdAt,
    steps: ['confirmed', 'packed', 'shipped', 'delivered'].map((step, index) => ({
      name: step,
      done: index === 0 && order.status === 'confirmed',
    })),
    lines: order.lines.map((line) => ({
      title: line.productTitle,
      variant_title: line.variantTitle ?? '',
      quantity: line.quantity,
      line_total: buildMoney(line.lineTotal),
    })),
    totals: describeOrderTotalsForTheme(order.totals, order.currency),
    address: describeAddressForTheme(locale, address),
    rate: {
      name: order.shippingRate.name,
      days: describeRateDays(context.theme, locale, order.shippingRate),
    },
    bank_transfer: order.bankTransfer
      ? {
          bank_name: order.bankTransfer.bankName,
          account_holder: order.bankTransfer.accountHolder,
          iban: order.bankTransfer.iban,
          cliq_alias: order.bankTransfer.cliqAlias,
          cancel_after_days: order.bankTransfer.cancelAfterDays,
        }
      : null,
    confirmation: order.confirmation
      ? {
          // Isolated left-to-right, so "+962•••••4567" reads the same inside Arabic text.
          recipient_mask: `\u2066${order.confirmation.recipientMask}\u2069`,
          can_resend: resendAt === null || resendAt.getTime() <= now.getTime(),
          resend_in: Math.max(0, Math.ceil(((resendAt?.getTime() ?? 0) - now.getTime()) / 1000)),
          confirm_url: `${context.prefix}/orders/${token}/confirm`,
          code_url: `${context.prefix}/orders/${token}/code`,
        }
      : null,
  };
}

/**
 * Handles an order's page and its forms: shows the order by its token (404 when it opens
 * none), or confirms it with the typed code, or sends a new one, and goes back to its page
 * saying how it went.
 *
 * @param context - The request, language, store, clients and theme.
 * @param token - The order's tracking token, from its address.
 * @param action - The form posted, if any.
 * @returns The order's page to go back to, or its objects.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 */
export async function handleOrderRequest(
  context: CheckoutContext,
  token: string,
  action: OrderAction | undefined,
): Promise<CheckoutResult> {
  const { request, store, checkoutApi } = context;
  const page = `${context.prefix}/orders/${token}`;
  // A card order's payment step (P5-05).
  if (action === 'pay' || action === 'payment' || action === 'cash-on-delivery') {
    return handleCardPaymentAction(context, token, action);
  }
  if (action && request.method !== 'POST') return { kind: 'redirect', location: page, cookies: [] };
  if (action) {
    const form = await request.formData().catch(() => new FormData());
    const address = request.headers.get('CF-Connecting-IP');
    const answer =
      action === 'confirm'
        ? await checkoutApi.confirmOrder(store.id, token, address, readFormValue(form, 'code', 20))
        : await checkoutApi.sendCode(
            store.id,
            token,
            address,
            form.get('channel') === 'sms' ? 'sms' : 'whatsapp',
          );
    const notice =
      'ok' in answer ? (action === 'confirm' ? 'confirmed' : 'code_sent') : answer.refused;
    return {
      kind: 'redirect',
      location: ORDER_NOTICES.includes(notice as OrderNotice) ? `${page}?notice=${notice}` : page,
      cookies: [],
    };
  }
  let order = await checkoutApi.readOrder(store.id, token);
  if (!order) return { kind: 'page', status: 404, objects: {}, cartCount: null };
  const url = new URL(request.url);
  // Back from the provider's page: its webhook usually lands within a moment.
  if (
    isOrderAwaitingCard(order) &&
    url.searchParams.get('payment') === 'return' &&
    (await waitForCardPaymentResult(context, token))
  ) {
    order = (await checkoutApi.readOrder(store.id, token)) ?? order;
  }
  const card = isOrderAwaitingCard(order)
    ? await describeCardPaymentForTheme(context, token)
    : null;
  const notice = url.searchParams.get('notice');
  return {
    kind: 'page',
    status: 200,
    objects: {
      order: {
        ...describeOrderForTheme(context, order, token, new Date()),
        card_payment: card?.theme ?? null,
      },
      order_notice: ORDER_NOTICES.includes(notice as OrderNotice) ? notice : null,
    },
    cartCount: null,
    ...(card ? { frameSources: card.frameSources } : {}),
  };
}

/**
 * Tells whether a cart may go to the checkout: it has lines and is priced in the store's
 * currency (the owner's decision for P4-05).
 *
 * @param cart - The priced cart.
 * @returns Whether its checkout button opens the checkout.
 */
export function canCartCheckout(cart: PricedCart): boolean {
  return cart.lines.length > 0 && cart.subtotal.currency === cart.storeCurrency;
}
