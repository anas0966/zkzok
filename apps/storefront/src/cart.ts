/**
 * The storefront's cart (P4-04): the cookies that carry it, the forms that change it
 * (`/cart/add`, `/cart/change`, `/cart/note`), the cart as the theme reads it, and the shipping
 * estimate on its page. A form posts, the Worker changes the cart through the checkout's routes
 * and goes back to the cart page; the `cart-drawer` island asks for the drawer instead. Cart
 * pages and answers are never kept in the page cache.
 * @module storefront
 */
import type { CartShippingEstimate, PricedCart } from '@zkzok/core/cart';
import { listCountryRegions, readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName, getTextDirection, type SupportedLocale } from '@zkzok/i18n';
import type { CartApiClient, CartRefusal, CartShopper } from './cart-api.ts';
import { readRequestCookie } from './cookies.ts';
import type { PlatformStore } from './platform-api.ts';
import type { CartAction } from './routes.ts';
import { renderThemeSection, translateThemeText, type Theme } from './theme.ts';

/** The cookie with the cart's token: HttpOnly, never readable by a script. */
export const CART_COOKIE = 'cart';

/** The cookie with the cart's units, for the header's count on cached pages. */
export const CART_COUNT_COOKIE = 'cart_count';

/** How long the cookies last: the cart's own lifetime, 30 days. */
const CART_COOKIE_MAX_AGE = 30 * 86_400;

/** The header the `cart-drawer` island sends to get the drawer instead of a page. */
export const CART_VIEW_HEADER = 'X-Cart-View';

/** The answer's header with the cart's units, for the island. */
export const CART_COUNT_HEADER = 'X-Cart-Count';

/** The notices the cart page shows, by the `notice` query value. */
const CART_NOTICES = [
  'out_of_stock',
  'limit_reached',
  'not_found',
  'validation',
  'rate_limited',
  'note_saved',
  // A reminder's links (P4-10).
  'reminder_expired',
  'unsubscribed',
] as const;
type CartNotice = (typeof CART_NOTICES)[number];

/** An amount as the theme's `money` filter takes it. */
interface ThemeMoney {
  readonly amountMinor: number;
  readonly currency: string;
}

/** The cart as the theme reads it (`cart`). */
export interface ThemeCart {
  readonly lines: readonly {
    readonly variant_id: string;
    readonly url: string;
    readonly title: string;
    readonly variant_title: string;
    readonly image: unknown;
    readonly quantity: number;
    readonly max_quantity: number;
    readonly price: ThemeMoney;
    readonly line_total: ThemeMoney | null;
    readonly available: boolean;
  }[];
  readonly item_count: number;
  readonly subtotal: ThemeMoney;
  readonly note: string | null;
  readonly note_enabled: boolean;
  readonly free_shipping: {
    readonly remaining: ThemeMoney;
    readonly reached: boolean;
    readonly percent: number;
  } | null;
}

/** The cart page's shipping estimate as the theme reads it (`cart_estimate`). */
export interface ThemeCartEstimate {
  readonly destinations: readonly ThemeDestination[];
  readonly asked: boolean;
  readonly ships_there: boolean;
  readonly rates: readonly {
    readonly name: string;
    readonly days: string | null;
    readonly price: ThemeMoney;
    readonly free: boolean;
  }[];
}

/** What a cart form led to: back to the cart page, or the drawer for the island. */
export type CartActionResult =
  | { readonly kind: 'redirect'; readonly location: string; readonly cookies: readonly string[] }
  | {
      readonly kind: 'drawer';
      readonly html: string;
      readonly count: number;
      readonly cookies: readonly string[];
    };

/**
 * Tells whether a path is one of the cart's (`/cart`, `/en/cart/add`…), which the page cache
 * never keeps.
 *
 * @param pathname - The request's path.
 * @returns Whether it is.
 */
export function isCartPath(pathname: string): boolean {
  return (
    /^(?:\/[a-z]{2})?\/cart(?:\/[a-z]+)?\/?$/u.test(pathname) ||
    readCartReminderLink(pathname) !== null
  );
}

/** A cart reminder's link (P4-10): bring the cart back, or stop the reminders. */
export interface CartReminderLink {
  readonly action: 'recover' | 'unsubscribe';
  readonly token: string;
}

/**
 * Reads a cart reminder's link from a path (`/cart/recover/<token>`, `/en/cart/unsubscribe/…`).
 *
 * @param pathname - The request's path.
 * @returns The link, or `null` for any other path.
 */
export function readCartReminderLink(pathname: string): CartReminderLink | null {
  const match = /^(?:\/[a-z]{2})?\/cart\/(recover|unsubscribe)\/([A-Za-z0-9_-]{43})$/u.exec(
    pathname,
  );
  if (!match) return null;
  return { action: match[1] === 'recover' ? 'recover' : 'unsubscribe', token: match[2] ?? '' };
}

/**
 * Follows a cart reminder's link: brings the cart back into this browser and opens the
 * checkout, or stops the reminders and says so on the cart page. A link that opens no cart
 * goes to the cart page saying it is gone.
 *
 * @param context - The link, the request, the page's language prefix, the store and the client.
 * @param context.link - The link.
 * @param context.request - The request (the shopper's address and cart).
 * @param context.locale - The page's language.
 * @param context.prefix - `''` or `/en`.
 * @param context.store - The store as read.
 * @param context.cartApi - The cart client.
 * @param context.secure - Whether over HTTPS.
 * @returns Where to go, and the cart's cookies.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 * @see buildCartCookies - the restored cart's cookies.
 */
export async function handleCartReminderLink(context: {
  readonly link: CartReminderLink;
  readonly request: Request;
  readonly locale: SupportedLocale;
  readonly prefix: string;
  readonly store: PlatformStore;
  readonly cartApi: CartApiClient;
  readonly secure: boolean;
}): Promise<{ readonly location: string; readonly cookies: readonly string[] }> {
  const { link, prefix, store, cartApi } = context;
  const shopper = readCartShopper(context.request, context.locale, store);
  if (link.action === 'unsubscribe') {
    const stopped = await cartApi.stopReminders(store.id, shopper, link.token);
    return {
      location: `${prefix}/cart?notice=${stopped ? 'unsubscribed' : 'reminder_expired'}`,
      cookies: [],
    };
  }
  const restored = await cartApi.restoreFromReminder(store.id, shopper, link.token);
  if (!restored) return { location: `${prefix}/cart?notice=reminder_expired`, cookies: [] };
  return {
    location: `${prefix}/checkout`,
    cookies: buildCartCookies(restored.cartToken, restored.itemCount, context.secure),
  };
}

/**
 * Builds the cart's cookies: the token (when the cart was just created) and the units.
 *
 * @param token - A new cart's token, or `null` to leave the cookie as it is.
 * @param count - The cart's units.
 * @param secure - Whether the page is served over HTTPS.
 * @returns The `Set-Cookie` values.
 */
export function buildCartCookies(token: string | null, count: number, secure: boolean): string[] {
  const attributes = `Path=/; Max-Age=${String(CART_COOKIE_MAX_AGE)}; SameSite=Lax${secure ? '; Secure' : ''}`;
  return [
    ...(token ? [`${CART_COOKIE}=${token}; HttpOnly; ${attributes}`] : []),
    `${CART_COUNT_COOKIE}=${String(Math.max(0, Math.trunc(count)))}; ${attributes}`,
  ];
}

/**
 * Tells whether a form post comes from the store's own pages: no `Origin` (not a browser) or
 * this one. With the cookie's SameSite=Lax, another site cannot change a shopper's cart.
 *
 * @param request - The POST.
 * @param url - Its URL.
 * @returns Whether it may change the cart.
 */
export function isSameOriginPost(request: Request, url: URL): boolean {
  const origin = request.headers.get('Origin');
  return origin === null || origin === url.origin;
}

/**
 * Reads who asks for the cart: the token from its cookie, their address, language and market.
 *
 * @param request - The request.
 * @param locale - The page's language.
 * @param store - The store as read for them (its market).
 * @returns The shopper.
 */
export function readCartShopper(
  request: Request,
  locale: SupportedLocale,
  store: PlatformStore,
): CartShopper {
  return {
    token: readRequestCookie(request, CART_COOKIE, /^[A-Za-z0-9_-]{43}$/u) ?? null,
    address: request.headers.get('CF-Connecting-IP'),
    locale,
    market: store.market.country,
  };
}

/**
 * Describes a priced cart for the theme: its lines with their addresses, its units, subtotal
 * and note, and how far it is from free shipping.
 *
 * @param cart - The cart.
 * @param prefix - The language's path prefix (`''` or `/en`).
 * @returns The `cart` object.
 */
export function describeCartForTheme(cart: PricedCart, prefix: string): ThemeCart {
  const free = cart.freeShipping;
  return {
    lines: cart.lines.map((line) => ({
      variant_id: line.variantId,
      url: `${prefix}/products/${encodeURIComponent(line.productHandle)}?variant=${line.variantId}`,
      title: line.productTitle,
      variant_title: line.title,
      image: line.image,
      quantity: line.quantity,
      max_quantity: line.maxQuantity,
      price: line.price.amount,
      line_total: line.lineTotal,
      available: line.lineTotal !== null,
    })),
    item_count: cart.itemCount,
    subtotal: cart.subtotal,
    note: cart.note,
    note_enabled: cart.noteEnabled,
    free_shipping: free
      ? {
          remaining: { amountMinor: free.remainingMinor, currency: cart.subtotal.currency },
          reached: free.remainingMinor === 0,
          percent:
            free.thresholdMinor === 0
              ? 100
              : Math.min(100, Math.floor((cart.subtotal.amountMinor * 100) / free.thresholdMinor)),
        }
      : null,
  };
}

/**
 * Reads the destination the cart page's estimate asks for (`?destination=JO` or `JO-AM`):
 * one of the store's markets, or one of its governorates.
 *
 * @param url - The page's URL.
 * @param store - The store (its markets).
 * @returns The country and governorate, or `null`.
 */
export function readCartDestination(
  url: URL,
  store: PlatformStore,
): { readonly country: string; readonly region: string | null } | null {
  const value = (url.searchParams.get('destination') ?? '').trim().toUpperCase();
  const country = value.split('-', 1)[0] ?? '';
  if (!store.markets.some((market) => market.country === country)) return null;
  if (value === country) return { country, region: null };
  return listCountryRegions(country).some((region) => region.code === value)
    ? { country, region: value }
    : null;
}

/** A country to choose, with its governorates, as the theme reads it. */
export interface ThemeDestination {
  readonly code: string;
  readonly name: string;
  readonly selected: boolean;
  readonly regions: readonly {
    readonly code: string;
    readonly name: string;
    readonly selected: boolean;
  }[];
}

/**
 * Describes countries to choose from, each with its governorates, named in the page's
 * language, the chosen ones marked.
 *
 * @param locale - The page's language.
 * @param countries - The countries, in order.
 * @param chosen - The chosen country and governorate, if any.
 * @param countryOnly - Whether a country is chosen only when no governorate is (the cart's
 *   estimate offers the whole country as its own choice).
 * @returns The destinations.
 */
export function describeThemeDestinations(
  locale: SupportedLocale,
  countries: readonly string[],
  chosen: { readonly country: string; readonly region: string | null } | null,
  countryOnly = false,
): ThemeDestination[] {
  return countries.map((country) => ({
    code: country,
    name: formatRegionName(locale, country),
    selected: chosen?.country === country && (!countryOnly || chosen.region === null),
    regions: listCountryRegions(country).map((region) => ({
      code: region.code,
      name: readRegionName(region.code, locale) ?? region.code,
      selected: chosen?.region === region.code,
    })),
  }));
}

/**
 * Says how long a rate takes ("2–3 days"), in the page's language.
 *
 * @param theme - The theme, for the texts.
 * @param locale - The page's language.
 * @param rate - Its days.
 * @param rate.minDays - At least, if known.
 * @param rate.maxDays - At most, if known.
 * @returns The text, or `null` without days.
 */
export function describeRateDays(
  theme: Theme,
  locale: SupportedLocale,
  rate: { readonly minDays: number | null; readonly maxDays: number | null },
): string | null {
  const { minDays, maxDays } = rate;
  if (minDays === null && maxDays === null) return null;
  if (minDays === maxDays || minDays === null || maxDays === null) {
    return translateThemeText(theme, locale, 'cart.days', { min: minDays ?? maxDays ?? 0 });
  }
  return translateThemeText(theme, locale, 'cart.days_range', { min: minDays, max: maxDays });
}

/**
 * Describes the shipping estimate for the cart page: the destinations to choose from (the
 * store's markets and their governorates) and, once asked, the rates there.
 *
 * @param theme - The theme, for the days' texts.
 * @param locale - The page's language.
 * @param store - The store.
 * @param destination - The destination asked for, if any.
 * @param estimate - Its estimate, if asked and answered.
 * @returns The `cart_estimate` object.
 * @see describeThemeDestinations - the destinations.
 * @see describeRateDays - the days.
 */
export function describeCartEstimate(
  theme: Theme,
  locale: SupportedLocale,
  store: PlatformStore,
  destination: { readonly country: string; readonly region: string | null } | null,
  estimate: CartShippingEstimate | null,
): ThemeCartEstimate {
  return {
    destinations: describeThemeDestinations(
      locale,
      store.markets.map((market) => market.country),
      destination,
      true,
    ),
    asked: destination !== null && estimate !== null,
    ships_there: estimate?.shipsThere ?? false,
    rates: (estimate?.rates ?? []).map((rate) => ({
      name: rate.name,
      days: describeRateDays(theme, locale, rate),
      price: rate.price,
      free: rate.price.amountMinor === 0,
    })),
  };
}

/**
 * Reads the cart page's notice from its address.
 *
 * @param url - The page's URL.
 * @returns The notice, or `null`.
 */
export function readCartNotice(url: URL): CartNotice | null {
  const notice = url.searchParams.get('notice');
  return CART_NOTICES.includes(notice as CartNotice) ? (notice as CartNotice) : null;
}

/**
 * Reads a cart form's text value, or an empty one for a file or a missing field.
 *
 * @param value - The form's value.
 * @returns The text.
 */
function readFormText(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Reads a cart form's whole number (a quantity), or `null` when it is not one from 0 to 99.
 *
 * @param value - The form's value.
 * @returns The number.
 */
function readFormQuantity(value: FormDataEntryValue | null): number | null {
  const text = readFormText(value).trim();
  if (!/^\d{1,2}$/u.test(text)) return null;
  return Number(text);
}

/** What `handleCartAction` needs. */
export interface CartActionContext {
  readonly request: Request;
  readonly action: CartAction;
  readonly locale: SupportedLocale;
  /** `''` for the store's default language, `/en` otherwise. */
  readonly prefix: string;
  readonly store: PlatformStore;
  readonly cartApi: CartApiClient;
  readonly theme: Theme;
  readonly secure: boolean;
}

/**
 * Handles a cart form: adds a line, changes a line or saves the note through the checkout's
 * routes, then goes back to the cart page (with a notice when refused), or answers the
 * drawer when the `cart-drawer` island asked for it.
 *
 * @param context - The request, the form's action, the page's language, the store, the cart
 *   client and the theme.
 * @returns Where to go, or the drawer, with the cart's cookies.
 * @throws PlatformApiUnavailableError when the checkout's routes cannot answer.
 * @see buildCartCookies - the cookies.
 */
export async function handleCartAction(context: CartActionContext): Promise<CartActionResult> {
  const { request, action, locale, prefix, store, cartApi } = context;
  const shopper = readCartShopper(request, locale, store);
  const form = await request.formData().catch(() => new FormData());
  const variantId = readFormText(form.get('variant_id')).slice(0, 64);
  let refusal: CartRefusal | null = null;
  let cart: PricedCart | null = null;
  let token: string | null = null;
  let added: string | null = null;
  let notice: CartNotice | null = null;
  if (action === 'add') {
    const quantity = readFormQuantity(form.get('quantity') ?? '1');
    const answer =
      quantity === null || quantity === 0
        ? ({ refused: 'validation' } as const)
        : await cartApi.addLine(store.id, shopper, { variantId, quantity });
    if ('ok' in answer) {
      ({ cart, token } = answer.ok);
      const line = cart.lines.find((item) => item.variantId === variantId);
      added = line ? [line.productTitle, line.title].filter(Boolean).join(' · ') : null;
    } else refusal = answer.refused;
  } else if (action === 'change') {
    const quantity = readFormQuantity(form.get('quantity'));
    const answer =
      quantity === null || !shopper.token
        ? ({ refused: shopper.token ? 'validation' : 'not_found' } as const)
        : await cartApi.updateLine(store.id, shopper, variantId, quantity);
    if ('ok' in answer) cart = answer.ok;
    else refusal = answer.refused;
  } else {
    const note = readFormText(form.get('note'));
    const answer = shopper.token
      ? await cartApi.saveNote(store.id, shopper, note)
      : ({ refused: 'not_found' } as const);
    if ('ok' in answer) {
      cart = answer.ok;
      notice = 'note_saved';
    } else refusal = answer.refused;
  }
  cart ??= await cartApi.readCart(store.id, shopper);
  const count = cart?.itemCount ?? 0;
  const cookies = buildCartCookies(token, count, context.secure);
  notice = refusal ?? notice;
  if (request.headers.get(CART_VIEW_HEADER) === 'drawer' && cart) {
    const html = await renderThemeSection(context.theme, 'cart-drawer', {
      request: { locale, dir: getTextDirection(locale) },
      routes: { root: prefix || '/', cart: `${prefix}/cart`, cart_change: `${prefix}/cart/change` },
      cart: describeCartForTheme(cart, prefix),
      cart_added: refusal ? null : added,
      cart_notice: notice,
    });
    return { kind: 'drawer', html, count, cookies };
  }
  return {
    kind: 'redirect',
    location: `${prefix}/cart${notice ? `?notice=${notice}` : ''}`,
    cookies,
  };
}
