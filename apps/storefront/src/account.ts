/**
 * The shopper's account pages (P4-08c; screens 32–35, 124): signing in with a code (32),
 * the overview (33), the orders (124), one order with its return request (34), and the
 * addresses (35). Every form works without JavaScript and posts back here; the session's
 * token lives in an HttpOnly cookie and goes to the platform in a header. Owner's decision
 * (P4-08): the basics only — no points, credit, wishlist or social sign-in. Never kept in the
 * page cache.
 * @module storefront
 */
import type { CustomerAddressWrite } from '@zkzok/core/customers';
import { MARKET_COUNTRY_CODES } from '@zkzok/core/stores/catalog';
import { formatDate, type SupportedLocale } from '@zkzok/i18n';
import type {
  AccountApiClient,
  AccountRefusal,
  CustomerOrderJson,
  OwnCustomerJson,
} from './account-api.ts';
import { describeThemeDestinations } from './cart.ts';
import {
  buildAddressInput,
  describeAddressForTheme,
  describeOrderTotalsForTheme,
  readSavedAddressValues,
  type CheckoutResult,
} from './checkout.ts';
import { readRequestCookie } from './cookies.ts';
import type { PlatformStore } from './platform-api.ts';
import type { AccountAction, AccountView } from './routes.ts';
import { translateThemeText, type Theme } from './theme.ts';

/** The cookie that keeps the shopper's session token. */
export const CUSTOMER_COOKIE = 'customer_session';

/** A session token's shape. */
const SESSION_TOKEN = /^[\w-]{43}$/u;

/** How many orders the overview shows. */
const RECENT_ORDERS = 3;

/** The reasons a shopper picks for a return; the merchant reads the chosen one's text. */
export const RETURN_REASONS = ['size', 'damaged', 'not_as_described', 'changed_mind', 'other'];

/** The notices an account page shows, by its `notice` query value. */
const ACCOUNT_NOTICES = [
  'signed_in',
  'profile_saved',
  'address_saved',
  'address_deleted',
  'return_requested',
] as const;

/** The address form's fields, as the page names them. */
const ADDRESS_FIELDS = [
  'label',
  'first_name',
  'last_name',
  'company',
  'address1',
  'address2',
  'city',
  'region',
  'postal_code',
  'country',
  'phone',
] as const;
type AddressField = (typeof ADDRESS_FIELDS)[number];

/** The service's field names, by the form's. */
const SERVICE_FIELDS: Readonly<Record<string, string>> = {
  firstName: 'first_name',
  lastName: 'last_name',
  postalCode: 'postal_code',
};

/** What the account's pages need. */
export interface AccountContext {
  readonly request: Request;
  readonly locale: SupportedLocale;
  /** `''` for the store's default language, `/en` otherwise. */
  readonly prefix: string;
  readonly store: PlatformStore;
  readonly accountApi: AccountApiClient;
  readonly theme: Theme;
  readonly secure: boolean;
}

/** The part of the route an account page reads. */
export interface AccountRouteParts {
  readonly accountView?: AccountView | undefined;
  readonly accountAction?: AccountAction | undefined;
  readonly handle?: string | undefined;
}

/** A refusal shown on a page: its code, and the form's field it names. */
interface ShownRefusal {
  readonly code: AccountRefusal;
  readonly field: string | null;
}

/**
 * Tells whether a path is one of the account's (`/account`, `/en/account/orders/1001`),
 * which the page cache never keeps.
 *
 * @param pathname - The request's path.
 * @returns Whether it is.
 */
export function isAccountPath(pathname: string): boolean {
  return /^(?:\/[a-z]{2})?\/account(?:\/[\w-]+){0,3}\/?$/u.test(pathname);
}

/**
 * Reads the session token from the shopper's cookie.
 *
 * @param request - The request.
 * @returns The token, or undefined.
 */
export function readCustomerSessionCookie(request: Request): string | undefined {
  return readRequestCookie(request, CUSTOMER_COOKIE, SESSION_TOKEN);
}

/**
 * Reads the signed-in shopper of a request: the customer of its session cookie, if live.
 *
 * @param request - The request.
 * @param accountApi - The account's client.
 * @param storeId - The store.
 * @returns The shopper, or `null`.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
export async function readSignedInCustomer(
  request: Request,
  accountApi: AccountApiClient,
  storeId: string,
): Promise<OwnCustomerJson | null> {
  const token = readCustomerSessionCookie(request);
  return token ? accountApi.readCustomer(storeId, token) : null;
}

/**
 * Builds the session cookie: lasting until the session ends when kept, else for the
 * browser's session; or one that clears it.
 *
 * @param session - The token and how long it lasts, or `null` to clear.
 * @param secure - Whether the page is served over HTTPS.
 * @returns The `Set-Cookie` value.
 */
export function buildCustomerCookie(
  session: {
    readonly token: string;
    readonly expiresAt: string;
    readonly persistent: boolean;
  } | null,
  secure: boolean,
): string {
  const attributes = `HttpOnly; Path=/; SameSite=Lax${secure ? '; Secure' : ''}`;
  if (!session) return `${CUSTOMER_COOKIE}=; ${attributes}; Max-Age=0`;
  const seconds = Math.max(0, Math.floor((Date.parse(session.expiresAt) - Date.now()) / 1000));
  return `${CUSTOMER_COOKIE}=${session.token}; ${attributes}${session.persistent ? `; Max-Age=${String(seconds)}` : ''}`;
}

/**
 * Reads a form's text value, trimmed and cut to a length.
 *
 * @param form - The form.
 * @param name - The field.
 * @param max - The longest kept.
 * @returns The text.
 */
function readFormText(form: FormData, name: string, max = 500): string {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * Reads where to go once signed in: a path of the store's own (the checkout, an account
 * page), never another site.
 *
 * @param value - The form's or query's `return_to`.
 * @param fallback - Where to go otherwise.
 * @returns The path.
 */
function readReturnPath(value: string | null, fallback: string): string {
  return value && /^\/(?![/\\])[\w\-/]{0,200}$/u.test(value) ? value : fallback;
}

/**
 * Formats an ISO time as a date in the page's language.
 *
 * @param locale - The language.
 * @param iso - The time.
 * @returns The date, e.g. `4 أكتوبر 2026`.
 */
function formatAccountDate(locale: SupportedLocale, iso: string): string {
  return formatDate(locale, new Date(iso), { dateStyle: 'medium' });
}

/**
 * Names where an order stands for the shopper: cancelled, waiting, being prepared, partly
 * shipped or shipped.
 *
 * @param order - Its status and its shipments' status.
 * @param order.status - The order's status.
 * @param order.fulfillmentStatus - How much of it shipped.
 * @returns The label's key under `account.status.`.
 */
function describeOrderStage(order: {
  readonly status: string;
  readonly fulfillmentStatus: string;
}): string {
  if (order.status !== 'confirmed') return order.status;
  if (order.fulfillmentStatus === 'fulfilled') return 'shipped';
  return order.fulfillmentStatus === 'partial' ? 'partial' : 'processing';
}

/**
 * Describes the shopper for the theme: their name, contact, orders and preferences.
 *
 * @param context - The page's language and the store.
 * @param customer - The shopper.
 * @returns The `account.customer` object.
 */
function describeCustomerForTheme(
  context: Pick<AccountContext, 'locale' | 'store'>,
  customer: OwnCustomerJson,
) {
  const name = `${customer.firstName} ${customer.lastName}`.trim();
  return {
    first_name: customer.firstName,
    last_name: customer.lastName,
    name,
    initials: ([name, customer.email, customer.phone].find(Boolean) ?? '·').charAt(0).toUpperCase(),
    email: customer.email,
    phone: customer.phone,
    locale: customer.locale,
    marketing: customer.marketingConsent,
    orders_count: customer.ordersCount,
    since: formatAccountDate(context.locale, customer.createdAt),
  };
}

/**
 * Describes the shopper's addresses for the theme, the default first.
 *
 * @param context - The page's language and prefix.
 * @param customer - The shopper.
 * @returns The addresses with their links.
 */
function describeAddressesForTheme(
  context: Pick<AccountContext, 'locale' | 'prefix'>,
  customer: OwnCustomerJson,
) {
  return customer.addresses.map((entry) => ({
    id: entry.id,
    label: entry.label,
    is_default: entry.isDefault,
    address: describeAddressForTheme(context.locale, entry.address),
    edit_url: `${context.prefix}/account/addresses?edit=${entry.id}`,
    delete_url: `${context.prefix}/account/addresses/${entry.id}/delete`,
  }));
}

/**
 * Describes a page of orders for the theme: each one's number, date, stage, total and units.
 *
 * @param context - The page's language and prefix.
 * @param page - The orders.
 * @returns The orders.
 */
function describeOrderListForTheme(
  context: Pick<AccountContext, 'locale' | 'prefix'>,
  page: Awaited<ReturnType<AccountApiClient['listOrders']>>,
) {
  return (page?.items ?? []).map((order) => ({
    number: order.number,
    url: `${context.prefix}/account/orders/${String(order.number)}`,
    date: formatAccountDate(context.locale, order.createdAt),
    stage: describeOrderStage(order),
    total: { amountMinor: order.total, currency: order.currency },
    item_count: order.itemCount,
  }));
}

/**
 * Describes one of the shopper's orders for the theme (34): its lines with what may come
 * back, its amounts, address, shipments and returns, and the return form.
 *
 * @param context - The page's language, prefix and theme.
 * @param order - The order.
 * @param error - The return's refusal, if any.
 * @returns The `account.order` object.
 */
function describeAccountOrderForTheme(
  context: Pick<AccountContext, 'locale' | 'prefix' | 'theme'>,
  order: CustomerOrderJson,
  error: ShownRefusal | null,
) {
  const { locale } = context;
  const buildMoney = (amountMinor: number) => ({ amountMinor, currency: order.currency });
  const titles = new Map(order.lines.map((line) => [line.id, line.productTitle]));
  return {
    number: order.number,
    date: formatAccountDate(locale, order.createdAt),
    stage: describeOrderStage(order),
    payment_method: order.paymentMethod,
    lines: order.lines.map((line) => ({
      id: line.id,
      title: line.productTitle,
      variant_title: line.variantTitle ?? '',
      quantity: line.quantity,
      line_total: buildMoney(line.lineTotal),
      returnable: line.returnableQuantity,
    })),
    item_count: order.lines.reduce((count, line) => count + line.quantity, 0),
    totals: describeOrderTotalsForTheme(order.totals, order.currency),
    refunded: order.refunded > 0 ? buildMoney(order.refunded) : null,
    address: describeAddressForTheme(locale, order.shippingAddress),
    rate: order.shippingRate.name,
    shipments: order.shipments.map((shipment) => ({
      status: shipment.status,
      carrier: shipment.carrier,
      tracking_number: shipment.trackingNumber,
      tracking_url: shipment.trackingUrl,
      date: formatAccountDate(locale, shipment.deliveredAt ?? shipment.createdAt),
    })),
    returns: order.returns.map((entry) => ({
      number: `R-${String(entry.number)}`,
      status: entry.status,
      reason: entry.reason,
      date: formatAccountDate(locale, entry.createdAt),
      items: entry.lines.map((line) => ({
        title: titles.get(line.orderLineId) ?? '',
        quantity: line.quantity,
      })),
    })),
    can_return: order.canRequestReturn,
    return_url: `${context.prefix}/account/orders/${String(order.number)}/return`,
    reasons: RETURN_REASONS,
    error,
  };
}

/**
 * Reads the address form's values: posted, the address being edited, or a new one's
 * defaults (the shopper's name and phone, the shopper's market's country).
 *
 * @param form - The posted form, if any.
 * @param editing - The address being edited, if any.
 * @param customer - The shopper.
 * @param store - The store (its market).
 * @returns The values.
 */
function readAddressValues(
  form: FormData | null,
  editing: OwnCustomerJson['addresses'][number] | null,
  customer: OwnCustomerJson,
  store: PlatformStore,
): Readonly<Record<AddressField, string>> & { readonly is_default: boolean } {
  if (form) {
    const values = Object.fromEntries(
      ADDRESS_FIELDS.map((field) => [field, readFormText(form, field)]),
    ) as Record<AddressField, string>;
    values.country = values.country.toUpperCase().slice(0, 2);
    values.region = values.region.toUpperCase();
    return { ...values, is_default: form.get('is_default') === 'on' };
  }
  return {
    label: editing?.label ?? '',
    ...readSavedAddressValues(editing?.address, customer, store.market.country),
    is_default: editing?.isDefault ?? customer.addresses.length === 0,
  };
}

/**
 * Describes the address form for the theme: its values, the countries and governorates, the
 * address it changes, and what refused it.
 *
 * @param context - The page's language and prefix.
 * @param values - The form's values.
 * @param addressId - The address it changes, or `null` for a new one.
 * @param error - The refusal, if any.
 * @returns The `account.address_form` object.
 */
function describeAddressFormForTheme(
  context: Pick<AccountContext, 'locale' | 'prefix'>,
  values: ReturnType<typeof readAddressValues>,
  addressId: string | null,
  error: ShownRefusal | null,
) {
  const countries = describeThemeDestinations(context.locale, MARKET_COUNTRY_CODES, {
    country: values.country,
    region: values.region === '' ? null : values.region,
  });
  return {
    values,
    address_id: addressId,
    countries,
    regions: countries.find((country) => country.selected)?.regions ?? [],
    action: `${context.prefix}/account/addresses/save`,
    cancel_url: `${context.prefix}/account/addresses`,
    error,
  };
}

/**
 * Turns the address form into what the platform saves.
 *
 * @param values - The form's values.
 * @returns The address to save.
 */
function buildAddressWrite(values: ReturnType<typeof readAddressValues>): CustomerAddressWrite {
  return {
    label: values.label || null,
    isDefault: values.is_default,
    address: { ...buildAddressInput(values), phone: values.phone || null },
  };
}

/**
 * Names a refusal's field as the page's form does.
 *
 * @param answer - The refusal.
 * @param answer.refused - Its code.
 * @param answer.field - The service's field, if any.
 * @returns The refusal to show.
 */
function readShownRefusal(answer: {
  readonly refused: AccountRefusal;
  readonly field?: string;
}): ShownRefusal {
  return {
    code: answer.refused,
    field: answer.field ? (SERVICE_FIELDS[answer.field] ?? answer.field) : null,
  };
}

/**
 * Shows an account page with its objects.
 *
 * @param view - The page.
 * @param objects - Its objects beside `account.view`.
 * @param status - The status.
 * @returns The result.
 */
function buildAccountPage(
  view: AccountView,
  objects: Readonly<Record<string, unknown>>,
  status = 200,
): CheckoutResult {
  return { kind: 'page', status, objects: { account: { view, ...objects } }, cartCount: null };
}

/**
 * Goes to another page.
 *
 * @param location - The page.
 * @param cookies - The cookies to set on the way.
 * @returns The result.
 */
function buildAccountRedirect(location: string, cookies: readonly string[] = []): CheckoutResult {
  return { kind: 'redirect', location, cookies };
}

/**
 * Handles the sign-in page (32): the contact form; posted, it sends a code (`send`) and asks
 * for it, or signs in with it (`verify`), sets the session's cookie and goes on.
 *
 * @param context - The request, language, store, client and theme.
 * @returns The page, or where to go once signed in.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
async function handleSignInRequest(context: AccountContext): Promise<CheckoutResult> {
  const { request, store, accountApi } = context;
  const url = new URL(request.url);
  const fallback = `${context.prefix}/account`;
  if (request.method !== 'POST') {
    const token = readCustomerSessionCookie(request);
    if (token && (await accountApi.readCustomer(store.id, token))) {
      return buildAccountRedirect(fallback);
    }
    return buildAccountPage('login', {
      login: {
        step: 'contact',
        contact: '',
        remember: true,
        return_to: readReturnPath(url.searchParams.get('return_to'), fallback),
        action: `${context.prefix}/account/login`,
        error: null,
      },
    });
  }
  const form = await request.formData().catch(() => new FormData());
  const contact = readFormText(form, 'contact', 200);
  const remember = form.get('remember') === 'on';
  const returnTo = readReturnPath(readFormText(form, 'return_to', 220), fallback);
  const address = request.headers.get('CF-Connecting-IP');
  const login = {
    contact,
    remember,
    return_to: returnTo,
    action: `${context.prefix}/account/login`,
  };
  if (form.get('intent') === 'verify') {
    const answer = await accountApi.signIn(store.id, address, {
      contact,
      code: readFormText(form, 'code', 20),
      remember,
    });
    if ('ok' in answer) {
      return buildAccountRedirect(
        returnTo === fallback ? `${fallback}?notice=signed_in` : returnTo,
        [buildCustomerCookie(answer.ok, context.secure)],
      );
    }
    return buildAccountPage(
      'login',
      { login: { ...login, step: 'code', error: readShownRefusal(answer) } },
      422,
    );
  }
  const sent = await accountApi.sendSignInCode(store.id, address, {
    contact,
    locale: context.locale === 'ar' ? 'ar' : 'en',
  });
  if ('ok' in sent) {
    return buildAccountPage('login', {
      login: {
        ...login,
        step: 'code',
        channel: sent.ok.channel,
        // Isolated left-to-right, so "+962•••••4567" reads the same inside Arabic text.
        recipient_mask: `\u2066${sent.ok.recipientMask}\u2069`,
        error: null,
      },
    });
  }
  // A code sent a moment ago still works: ask for it.
  const step = sent.refused === 'too_soon' ? 'code' : 'contact';
  return buildAccountPage(
    'login',
    { login: { ...login, step, error: readShownRefusal(sent) } },
    422,
  );
}

/**
 * Handles a signed-in shopper's form: signing out, the profile, an address saved or deleted,
 * a return asked for. A refusal of a form with fields shows its page again, saying why.
 *
 * @param context - The request, language, store, client and theme.
 * @param route - The page and the form.
 * @param token - The session's token.
 * @param customer - The shopper.
 * @returns Where to go, or the page with the refusal.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
async function handleAccountAction(
  context: AccountContext,
  route: AccountRouteParts,
  token: string,
  customer: OwnCustomerJson,
): Promise<CheckoutResult> {
  const { request, store, accountApi, prefix } = context;
  const form = await request.formData().catch(() => new FormData());
  const base = `${prefix}/account`;
  switch (route.accountAction) {
    case 'logout': {
      await accountApi.signOut(store.id, token);
      return buildAccountRedirect(prefix || '/', [buildCustomerCookie(null, context.secure)]);
    }
    case 'profile': {
      const locale = readFormText(form, 'locale', 2);
      const answer = await accountApi.saveDetails(store.id, token, {
        firstName: readFormText(form, 'first_name', 200),
        lastName: readFormText(form, 'last_name', 200),
        locale: locale === 'ar' || locale === 'en' ? locale : null,
        marketingConsent: form.get('marketing') === 'on',
      });
      if ('ok' in answer) return buildAccountRedirect(`${base}?notice=profile_saved`);
      return renderAccountView(context, { accountView: 'overview' }, token, customer, {
        profileError: readShownRefusal(answer),
      });
    }
    case 'save': {
      const addressId = readFormText(form, 'address_id', 64) || null;
      const values = readAddressValues(form, null, customer, store);
      const answer = await accountApi.saveAddress(
        store.id,
        token,
        addressId,
        buildAddressWrite(values),
      );
      if ('ok' in answer) return buildAccountRedirect(`${base}/addresses?notice=address_saved`);
      return buildAccountPage(
        'addresses',
        {
          ...describeAccountShell(context, customer, 'addresses'),
          addresses: describeAddressesForTheme(context, customer),
          address_form: describeAddressFormForTheme(
            context,
            values,
            addressId,
            readShownRefusal(answer),
          ),
        },
        422,
      );
    }
    case 'delete': {
      await accountApi.deleteAddress(store.id, token, route.handle ?? '');
      return buildAccountRedirect(`${base}/addresses?notice=address_deleted`);
    }
    case 'return': {
      const number = Number(route.handle);
      const order = await accountApi.readOrder(store.id, token, number);
      if (!('ok' in order)) return buildAccountRedirect(`${base}/orders`);
      const lines = order.ok.lines
        .map((line) => ({
          orderLineId: line.id,
          quantity: Math.trunc(Number(readFormText(form, `quantity_${line.id}`, 6)) || 0),
        }))
        .filter((line) => line.quantity > 0);
      const reason = readFormText(form, 'reason', 40);
      const answer = await accountApi.requestReturn(
        store.id,
        token,
        request.headers.get('CF-Connecting-IP'),
        number,
        {
          lines,
          reason: RETURN_REASONS.includes(reason)
            ? translateThemeText(context.theme, context.locale, `account.reason.${reason}`)
            : '',
          note: readFormText(form, 'note', 1000) || null,
        },
      );
      if ('ok' in answer) {
        return buildAccountRedirect(`${base}/orders/${String(number)}?notice=return_requested`);
      }
      return buildAccountPage(
        'order',
        {
          ...describeAccountShell(context, customer, 'orders'),
          order: describeAccountOrderForTheme(context, order.ok, readShownRefusal(answer)),
        },
        422,
      );
    }
    default:
      return buildAccountRedirect(base);
  }
}

/**
 * Describes what every signed-in account page shows: the shopper, the side menu with the
 * current page, the sign-out form, and the page's notice.
 *
 * @param context - The request, language, prefix and store.
 * @param customer - The shopper.
 * @param current - The menu's current page.
 * @returns The page's shared objects.
 */
function describeAccountShell(
  context: Pick<AccountContext, 'request' | 'locale' | 'prefix' | 'store'>,
  customer: OwnCustomerJson,
  current: 'overview' | 'orders' | 'addresses',
) {
  const base = `${context.prefix}/account`;
  const notice = new URL(context.request.url).searchParams.get('notice');
  return {
    customer: describeCustomerForTheme(context, customer),
    nav: [
      { name: 'overview', icon: 'home', url: base },
      { name: 'orders', icon: 'bag', url: `${base}/orders` },
      { name: 'addresses', icon: 'pin', url: `${base}/addresses` },
    ].map((item) => ({ ...item, current: item.name === current })),
    logout_url: `${base}/logout`,
    notice: ACCOUNT_NOTICES.includes(notice as (typeof ACCOUNT_NOTICES)[number]) ? notice : null,
  };
}

/**
 * Shows a signed-in shopper's page: the overview (33), the orders (124), an order (34), or
 * the addresses (35) with the form to add or change one.
 *
 * @param context - The request, language, store, client and theme.
 * @param route - The page.
 * @param token - The session's token.
 * @param customer - The shopper.
 * @param shown - A refusal of the profile form to show, if any.
 * @param shown.profileError - The profile's refusal.
 * @returns The page.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
async function renderAccountView(
  context: AccountContext,
  route: AccountRouteParts,
  token: string,
  customer: OwnCustomerJson,
  shown: { readonly profileError?: ShownRefusal } = {},
): Promise<CheckoutResult> {
  const { request, store, accountApi } = context;
  const url = new URL(request.url);
  switch (route.accountView) {
    case 'orders': {
      const wanted = Number(url.searchParams.get('page') ?? '1');
      const page = await accountApi.listOrders(
        store.id,
        token,
        Number.isSafeInteger(wanted) && wanted > 0 ? wanted : 1,
      );
      const current = page?.page ?? 1;
      const count = page?.pageCount ?? 1;
      const listUrl = `${context.prefix}/account/orders`;
      return buildAccountPage('orders', {
        ...describeAccountShell(context, customer, 'orders'),
        orders: describeOrderListForTheme(context, page),
        pagination: {
          page: current,
          count,
          previous_url: current > 1 ? `${listUrl}?page=${String(current - 1)}` : null,
          next_url: current < count ? `${listUrl}?page=${String(current + 1)}` : null,
        },
      });
    }
    case 'order': {
      const answer = await accountApi.readOrder(store.id, token, Number(route.handle));
      if (!('ok' in answer)) return { kind: 'page', status: 404, objects: {}, cartCount: null };
      return buildAccountPage('order', {
        ...describeAccountShell(context, customer, 'orders'),
        order: describeAccountOrderForTheme(context, answer.ok, null),
      });
    }
    case 'addresses': {
      const editId = url.searchParams.get('edit');
      const editing = customer.addresses.find((entry) => entry.id === editId) ?? null;
      const adding = url.searchParams.get('new') === '1' || customer.addresses.length === 0;
      return buildAccountPage('addresses', {
        ...describeAccountShell(context, customer, 'addresses'),
        addresses: describeAddressesForTheme(context, customer),
        add_url: `${context.prefix}/account/addresses?new=1`,
        address_form:
          editing || adding
            ? describeAddressFormForTheme(
                context,
                readAddressValues(null, editing, customer, store),
                editing?.id ?? null,
                null,
              )
            : null,
      });
    }
    default: {
      const recent = await accountApi.listOrders(store.id, token, 1);
      const addresses = describeAddressesForTheme(context, customer);
      return buildAccountPage(
        'overview',
        {
          ...describeAccountShell(context, customer, 'overview'),
          recent_orders: describeOrderListForTheme(context, recent).slice(0, RECENT_ORDERS),
          orders_url: `${context.prefix}/account/orders`,
          default_address: addresses.find((entry) => entry.is_default) ?? null,
          addresses_url: `${context.prefix}/account/addresses`,
          address_count: addresses.length,
          profile: {
            action: `${context.prefix}/account/profile`,
            error: shown.profileError ?? null,
          },
        },
        shown.profileError ? 422 : 200,
      );
    }
  }
}

/**
 * Handles an account path (P4-08c): the sign-in page and its form for anyone; every other
 * page and form for a signed-in shopper only — without a live session, to the sign-in page
 * (its cookie cleared), coming back here once signed in.
 *
 * @param context - The request, language, store, client and theme.
 * @param route - The page and the form.
 * @returns Where to go, or the page's objects.
 * @throws PlatformApiUnavailableError when the platform cannot answer.
 */
export async function handleAccountRequest(
  context: AccountContext,
  route: AccountRouteParts,
): Promise<CheckoutResult> {
  if (route.accountView === 'login') return handleSignInRequest(context);
  const token = readCustomerSessionCookie(context.request);
  const customer = token ? await context.accountApi.readCustomer(context.store.id, token) : null;
  if (!token || !customer) {
    const url = new URL(context.request.url);
    const back = context.request.method === 'GET' ? `${url.pathname}${url.search}` : '';
    const login = `${context.prefix}/account/login${back ? `?return_to=${encodeURIComponent(back)}` : ''}`;
    return buildAccountRedirect(login, token ? [buildCustomerCookie(null, context.secure)] : []);
  }
  if (context.request.method === 'POST' && route.accountAction) {
    return handleAccountAction(context, route, token, customer);
  }
  return renderAccountView(context, route, token, customer);
}
