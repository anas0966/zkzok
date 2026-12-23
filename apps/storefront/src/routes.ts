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
  | 'password'
  | '404';

/** What a form posts to the cart (P4-04): add a line, change a line, save the note. */
export const CART_ACTIONS = ['add', 'change', 'note'] as const;
export type CartAction = (typeof CART_ACTIONS)[number];

/** What an order page's forms post (P4-05): its cash-on-delivery code, or a new one. */
export const ORDER_ACTIONS = ['confirm', 'code'] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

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
