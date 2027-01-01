/**
 * The storefront's addresses (P3-04a; content pages in P3-06b): the page a path asks for, and
 * its language. The store's
 * default language has no prefix (`/products/x`); its others do (`/en/products/x`).
 * @module storefront
 */
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n/locales';

/** The theme's page templates. */
export type ThemePageName =
  | 'index'
  | 'collection'
  | 'product'
  | 'page'
  | 'search'
  | 'cart'
  | 'checkout'
  | 'order'
  | 'account'
  | 'password'
  | 'closed'
  | '404';

/** What a form posts to the cart (P4-04): add a line, change a line, save the note. */
export const CART_ACTIONS = ['add', 'change', 'note'] as const;
export type CartAction = (typeof CART_ACTIONS)[number];

/**
 * What an order's page asks for: its cash-on-delivery code or a new one (P4-05, posted), and a
 * card order's payment (P5-05): the provider's page (`pay`), the payment's state for the page's
 * island (`payment`), and cash on delivery instead (`cash-on-delivery`, posted).
 */
export const ORDER_ACTIONS = ['confirm', 'code', 'pay', 'payment', 'cash-on-delivery'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

/**
 * The shopper's account pages (P4-08c; screens 32–35, 124): sign in, the overview, the
 * orders, one order, the addresses.
 */
export const ACCOUNT_VIEWS = ['login', 'overview', 'orders', 'order', 'addresses'] as const;
export type AccountView = (typeof ACCOUNT_VIEWS)[number];

/**
 * What the account's forms post (P4-08c): signing in (send, resend, verify the code), out,
 * the profile, an address saved or deleted, a return asked for.
 */
export const ACCOUNT_ACTIONS = ['login', 'logout', 'profile', 'save', 'delete', 'return'] as const;
export type AccountAction = (typeof ACCOUNT_ACTIONS)[number];

/** An order's number in an account path. */
const ORDER_NUMBER = /^[1-9]\d{0,9}$/u;

/** An address's id in an account path. */
const ADDRESS_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u;

/** An order's tracking token in its address: 43 characters of base64url. */
const ORDER_TOKEN = /^[\w-]{43}$/u;

/** What a path asks for. */
export interface StorefrontRoute {
  /** The page's language. */
  readonly locale: SupportedLocale;
  /** A theme page, or the search suggestions' JSON (P3-05a). */
  readonly page: ThemePageName | 'suggest';
  /** The product's, collection's or content page's handle, decoded. */
  readonly handle?: string;
  /** The path without its language prefix, for links to the same page in another language. */
  readonly path: string;
  /** For the cart's form paths (`/cart/add`…, P4-04): what the form posts. */
  readonly cartAction?: CartAction;
  /** For an order page's form paths (`/orders/<token>/confirm`, P4-05). */
  readonly orderAction?: OrderAction;
  /** For the account's pages (P4-08c): which one. */
  readonly accountView?: AccountView;
  /** For the account's form paths (`/account/addresses/save`…). */
  readonly accountAction?: AccountAction;
}

/** The languages a store offers. */
export interface StoreLanguages {
  readonly locales: readonly SupportedLocale[];
  readonly defaultLocale: SupportedLocale;
}

/** The paths that name one item by its handle, and the page each opens. */
const HANDLE_PAGES = { products: 'product', collections: 'collection', pages: 'page' } as const;

/** The longest handle accepted (as the catalog stores them). */
const MAX_HANDLE_LENGTH = 255;

/**
 * Decodes a path segment used as a handle.
 *
 * @param segment - The raw segment.
 * @returns The handle, or null when malformed or too long.
 */
function readHandleSegment(segment: string): string | null {
  try {
    const handle = decodeURIComponent(segment);
    return handle.length > 0 && handle.length <= MAX_HANDLE_LENGTH ? handle : null;
  } catch {
    return null;
  }
}

/**
 * Reads the language a path's prefix names, before the store's languages are known, so the
 * store is read in it (its theme's texts, P3-04b). The platform falls back to the store's
 * language when the store does not offer it, and `readStorefrontRoute` then decides the page.
 *
 * @param pathname - The request path.
 * @returns The prefix's language, or undefined without one.
 * @see readStorefrontRoute - the page and its language, once the store is known.
 */
export function readPathLocale(pathname: string): SupportedLocale | undefined {
  const first = pathname.split('/').find((segment) => segment.length > 0);
  return first !== undefined && isSupportedLocale(first) ? first : undefined;
}

/**
 * Reads an account path after `/account` (P4-08c): its page, the order's number or the
 * address's id it names, and the form it posts to.
 *
 * @param segments - The segments after `account`.
 * @returns The account's part of the route, or null for no account path.
 */
function readAccountRoute(
  segments: readonly string[],
): Pick<StorefrontRoute, 'accountView' | 'accountAction' | 'handle'> | null {
  const [first, second, third, fourth] = segments;
  if (fourth !== undefined) return null;
  if (first === undefined) return { accountView: 'overview' };
  if (second === undefined) {
    if (first === 'login') return { accountView: 'login', accountAction: 'login' };
    if (first === 'logout') return { accountView: 'overview', accountAction: 'logout' };
    if (first === 'profile') return { accountView: 'overview', accountAction: 'profile' };
    if (first === 'orders') return { accountView: 'orders' };
    if (first === 'addresses') return { accountView: 'addresses' };
    return null;
  }
  if (first === 'orders' && ORDER_NUMBER.test(second)) {
    if (third === undefined) return { accountView: 'order', handle: second };
    if (third === 'return')
      return { accountView: 'order', handle: second, accountAction: 'return' };
    return null;
  }
  if (first === 'addresses' && third === undefined && second === 'save') {
    return { accountView: 'addresses', accountAction: 'save' };
  }
  if (first === 'addresses' && ADDRESS_ID.test(second) && third === 'delete') {
    return { accountView: 'addresses', handle: second, accountAction: 'delete' };
  }
  return null;
}

/**
 * Reads the page and language of a storefront path. Anything else (an unknown path, a prefix
 * the store does not offer, the default language's own prefix, a malformed handle) is the
 * not-found page.
 *
 * @param pathname - The request path.
 * @param store - The store's languages.
 * @returns The route.
 */
export function readStorefrontRoute(pathname: string, store: StoreLanguages): StorefrontRoute {
  const segments = pathname.split('/').filter((segment) => segment.length > 0);
  const [first] = segments;
  const prefixed =
    first !== undefined &&
    isSupportedLocale(first) &&
    first !== store.defaultLocale &&
    store.locales.includes(first);
  const locale = prefixed ? first : store.defaultLocale;
  const rest = prefixed ? segments.slice(1) : segments;
  const path = `/${rest.join('/')}`;
  const notFound: StorefrontRoute = { locale, page: '404', path };
  const [kind, segment, extra] = rest;
  if (kind === undefined) return { locale, page: 'index', path: '/' };
  if (kind === 'search' && segment === undefined) return { locale, page: 'search', path };
  // The cart (P4-04): its page, and the paths its forms post to.
  if (kind === 'cart' && segment === undefined) return { locale, page: 'cart', path };
  if (kind === 'cart' && extra === undefined && CART_ACTIONS.includes(segment as CartAction)) {
    return { locale, page: 'cart', path, cartAction: segment as CartAction };
  }
  // The checkout and an order's page by its tracking token (P4-05).
  if (kind === 'checkout' && segment === undefined) return { locale, page: 'checkout', path };
  if (kind === 'orders' && segment !== undefined && ORDER_TOKEN.test(segment)) {
    if (rest.length === 2) return { locale, page: 'order', handle: segment, path };
    if (rest.length === 3 && ORDER_ACTIONS.includes(extra as OrderAction)) {
      return { locale, page: 'order', handle: segment, path, orderAction: extra as OrderAction };
    }
  }
  if (kind === 'account') {
    const account = readAccountRoute(rest.slice(1));
    return account ? { locale, page: 'account', path, ...account } : notFound;
  }
  if (kind === 'search' && segment === 'suggest' && extra === undefined) {
    return { locale, page: 'suggest', path };
  }
  if (Object.hasOwn(HANDLE_PAGES, kind) && segment !== undefined && extra === undefined) {
    const handle = readHandleSegment(segment);
    if (handle === null) return notFound;
    return { locale, page: HANDLE_PAGES[kind as keyof typeof HANDLE_PAGES], handle, path };
  }
  return notFound;
}

/**
 * The path prefix of a language: none for the store's default.
 *
 * @param locale - The language.
 * @param store - The store's languages.
 * @returns `''` or `/<locale>`.
 * @see readStorefrontRoute - reads it back.
 */
export function buildLocalePrefix(locale: SupportedLocale, store: StoreLanguages): string {
  return locale === store.defaultLocale ? '' : `/${locale}`;
}

/**
 * Tells whether a store shows nothing but one page: its password (P3-06d), or "back soon"
 * while billing has closed it (P5-12).
 *
 * @param store - The public store.
 * @param store.locked - Whether it asks for its password.
 * @param store.closed - Whether billing closed it.
 * @returns True when shut.
 */
export function isStoreShut(store: {
  readonly locked: boolean;
  readonly closed: boolean;
}): boolean {
  return store.locked || store.closed;
}
