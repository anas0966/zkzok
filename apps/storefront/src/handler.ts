/**
 * Handles every storefront request (P3-02): picks the store from the host, redirects to its
 * main host, and renders the page, with the security headers on every response.
 * @module storefront
 */
import { parseAcceptLanguage, resolveLocale, type SupportedLocale } from '@zkzok/i18n/locales';
import { normalizeRequestHost, readStoreHost } from './hosts.ts';
import {
  buildPageCacheKey,
  handleStoreUpdatesRequest,
  STORE_UPDATES_PATH,
  isPageCacheable,
  readCachedPage,
  readStoreVersion,
  savePageInCache,
  type PageCache,
  type StoreVersionTable,
} from './page-cache.ts';
import {
  createPlatformApiClient,
  PlatformApiUnavailableError,
  type PlatformApiEnv,
  type PlatformStore,
} from './platform-api.ts';
import { renderPlatformPage, type PlatformPage } from './platform-pages.ts';
import { MARKET_PATH, readMarketChoice, readMarketCookie } from './market.ts';
import { buildLocalePrefix, isStoreShut, readPathLocale, readStorefrontRoute } from './routes.ts';
import { createCartApiClient } from './cart-api.ts';
import {
  CART_COUNT_HEADER,
  buildCartCookies,
  describeCartEstimate,
  describeCartForTheme,
  handleCartAction,
  handleCartReminderLink,
  isCartPath,
  readCartReminderLink,
  isSameOriginPost,
  readCartDestination,
  readCartNotice,
  readCartShopper,
} from './cart.ts';
import { createAccountApiClient } from './account-api.ts';
import {
  handleAccountRequest,
  isAccountPath,
  readCustomerSessionCookie,
  readSignedInCustomer,
} from './account.ts';
import { createCheckoutApiClient } from './checkout-api.ts';
import {
  canCartCheckout,
  handleCheckoutRequest,
  handleOrderRequest,
  isCheckoutPath,
} from './checkout.ts';
import { buildThemePreviewCookie, readThemePreviewToken } from './theme-preview.ts';
import { readSearchEngineFile } from './sitemap.ts';
import { buildSearchSuggestions } from './suggestions.ts';
import { buildStorefrontSecurityHeaders } from './security-headers.ts';
import { renderStorefrontPage } from './storefront-pages.ts';
import { listTrackerSources, type TrackerSources } from '@zkzok/core/online-store/trackers';
import { buildStoreAccessCookie, readStoreAccessToken } from './store-access.ts';
import { readSafeRedirectPath } from '@zkzok/ui/paths';
import { DEFAULT_THEME } from '../themes/default/index.ts';

/** The Worker's bindings and variables (`wrangler.jsonc`), and the API's (`PlatformApiEnv`). */
export interface StorefrontEnv extends PlatformApiEnv {
  /** Host name → store, and each store's page-cache version (Workers KV, ADR-0025). */
  readonly STORE_HOSTS: StoreVersionTable;
  /** The token the platform's worker sends new store versions with (P3-07). */
  readonly CACHE_TOKEN?: string;
  /** The image service's origin, allowed by the page policy (space-separated when several). */
  readonly IMAGE_ORIGINS?: string;
  /** The admin's origin, the only one that may frame a theme preview (ADR-0022). */
  readonly ADMIN_ORIGIN?: string;
}

/** The edge cache and how to finish work after answering (the Worker's `ctx.waitUntil`). */
export interface EdgeCache {
  readonly pages: PageCache;
  readonly waitUntil: (work: Promise<unknown>) => void;
}

/** Seconds a shopper is asked to wait before trying again when the API is down. */
const RETRY_AFTER_SECONDS = 30;

/** Answers load balancers and the test runner, on any host. */
const HEALTH_PATH = '/health/live';

/** Where a password-protected store's form posts (P3-06d): the only path that takes a POST. */
const PASSWORD_PATH = '/password';

/** The longest form body read: a password and a path, never more. */
const PASSWORD_FORM_LIMIT = 4096;

/** A password attempt read from its form: the password, and the store path to go back to. */
interface PasswordAttempt {
  readonly password: string;
  readonly returnTo: string;
}

/**
 * Reads a password form; a body that is too long or not a form reads as empty, and the path
 * to go back to is kept only when it is this store's own (no open redirect).
 *
 * @param request - The POST request.
 * @returns The attempt.
 * @see readSafeRedirectPath - the path rule.
 */
async function readPasswordAttempt(request: Request): Promise<PasswordAttempt> {
  // A form, and a short one: a declared length past the limit is never read.
  const isForm = request.headers
    .get('Content-Type')
    ?.startsWith('application/x-www-form-urlencoded');
  const declared = Number(request.headers.get('Content-Length') ?? 0);
  const text = isForm && declared <= PASSWORD_FORM_LIMIT ? await request.text() : '';
  const form = new URLSearchParams(text.length <= PASSWORD_FORM_LIMIT ? text : '');
  return {
    password: form.get('password') ?? '',
    returnTo: readSafeRedirectPath(form.get('return_to')),
  };
}

/**
 * Builds a response with the security headers, never cached until the cache task (P3-07)
 * gives pages their keys.
 *
 * @param body - The body, or null.
 * @param init - Status and extra headers.
 * @param context - Whether the request was HTTPS, the image origins, inline style fingerprints.
 * @returns The response.
 */
function buildResponse(
  body: string | null,
  init: { readonly status: number; readonly headers?: Readonly<Record<string, string>> },
  context: {
    readonly secure: boolean;
    readonly imageOrigins: readonly string[];
    readonly styleHashes?: readonly string[];
    readonly frameAncestors?: readonly string[];
    readonly trackerSources?: TrackerSources;
    readonly frameSources?: readonly string[];
  },
): Response {
  return new Response(body, {
    status: init.status,
    headers: {
      ...buildStorefrontSecurityHeaders(context),
      'Cache-Control': 'no-store',
      ...init.headers,
    },
  });
}

/**
 * Builds an HTML page response; a HEAD request gets the headers alone.
 *
 * @param request - The request.
 * @param page - Which platform page.
 * @param locale - Its language.
 * @param status - The status code.
 * @param context - Security header context.
 * @param extra - Extra headers.
 * @param extra.headers - More headers (e.g. `Retry-After`).
 * @returns The response.
 */
async function buildPageResponse(
  request: Request,
  page: PlatformPage,
  locale: SupportedLocale,
  status: number,
  context: { readonly secure: boolean; readonly imageOrigins: readonly string[] },
  extra: { readonly headers?: Readonly<Record<string, string>> } = {},
): Promise<Response> {
  const html = await renderPlatformPage(page, locale);
  return buildResponse(
    request.method === 'HEAD' ? null : html,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': locale,
        'X-Robots-Tag': 'noindex',
        ...extra.headers,
      },
    },
    context,
  );
}

/**
 * Handles a storefront request. The store comes from the request URL's host alone; headers
 * such as `X-Forwarded-Host` are ignored. Unknown hosts get a 404 that says nothing about
 * other stores; a store's other hosts redirect (301) to its main one. The store is then read
 * from the platform (P3-03): one that is not public is a 404 too, and an API that cannot
 * answer gives a 503 asking to try again. Its pages are the theme's (P3-04a), with the
 * theme's inline stylesheets (its own, and the merchant's colour) allowed by their fingerprints.
 * `/market` chooses the shopper's market, and `/search/suggest` answers the search island
 * (P3-05a). Pages everyone sees come from the edge cache when kept (P3-07).
 *
 * @param request - The request.
 * @param env - The Worker's bindings.
 * @param fetcher - The fetch the API client uses (the runtime's; tests pass a fake).
 * @param edge - The edge cache (P3-07, ADR-0025): pages everyone sees are kept there under
 *   the store's version. Without it every page is rendered.
 * @returns The response.
 * @see createPlatformApiClient - the store's read.
 * @see normalizeRequestHost - the host rules.
 * @see readStoreHost - the lookup.
 * @see renderPlatformPage - the platform's own pages.
 * @see renderStorefrontPage - the store's pages.
 * @see readMarketChoice - the market picker.
 * @see buildSearchSuggestions - the search suggestions.
 */
export async function handleStorefrontRequest(
  request: Request,
  env: StorefrontEnv,
  fetcher: typeof fetch = (input, init) => fetch(input, init),
  edge?: EdgeCache,
): Promise<Response> {
  const url = new URL(request.url);
  const context = {
    secure: url.protocol === 'https:',
    imageOrigins: (env.IMAGE_ORIGINS ?? '').split(' ').filter(Boolean),
  };
  // Store updates from the platform's worker: versions (P3-07) and hosts (P3-08a), any host.
  if (url.pathname === STORE_UPDATES_PATH) {
    return handleStoreUpdatesRequest(request, env.STORE_HOSTS, env.CACHE_TOKEN);
  }
  const posting = request.method === 'POST' && url.pathname === PASSWORD_PATH;
  // The cart's forms post too (P4-04), and the checkout's and an order's (P4-05); these
  // pages are a shopper's own, never kept in the page cache.
  const cartPath = isCartPath(url.pathname);
  const checkoutPath = isCheckoutPath(url.pathname);
  // The shopper's account (P4-08c): their own pages and forms, signed in by a cookie.
  const accountPath = isAccountPath(url.pathname);
  const shopperPath = cartPath || checkoutPath || accountPath;
  const cartPost = request.method === 'POST' && cartPath;
  const checkoutPost = request.method === 'POST' && (checkoutPath || accountPath);
  if (
    request.method !== 'GET' &&
    request.method !== 'HEAD' &&
    !posting &&
    !cartPost &&
    !checkoutPost
  ) {
    return buildResponse(null, { status: 405, headers: { Allow: 'GET, HEAD' } }, context);
  }
  if (url.pathname === HEALTH_PATH) {
    return buildResponse('ok', { status: 200, headers: { 'Content-Type': 'text/plain' } }, context);
  }
  const host = normalizeRequestHost(url.hostname);
  const store = host === null ? null : await readStoreHost(env.STORE_HOSTS, host);
  const readVisitorLocale = () =>
    resolveLocale(parseAcceptLanguage(request.headers.get('Accept-Language') ?? ''));
  if (!store) return buildPageResponse(request, 'not-found', readVisitorLocale(), 404, context);
  if (store.primaryHost !== host) {
    // Only the path and query come from the request, so the target host is always the table's.
    const target = `${url.protocol}//${store.primaryHost}${url.port ? `:${url.port}` : ''}${url.pathname}${url.search}`;
    return buildResponse(null, { status: 301, headers: { Location: target } }, context);
  }
  if (url.pathname === MARKET_PATH && !posting) {
    const choice = readMarketChoice(url);
    return buildResponse(
      null,
      {
        status: 303,
        headers: {
          Location: choice.location,
          ...(choice.cookie ? { 'Set-Cookie': choice.cookie } : {}),
        },
      },
      context,
    );
  }
  const preview = readThemePreviewToken(request, url);
  const access = readStoreAccessToken(request);
  // The page cache (ADR-0025): never for a form, a preview or a visitor let in, whose pages
  // differ from everyone's.
  const cacheKey =
    edge && !posting && !shopperPath && !preview && !access
      ? buildPageCacheKey({
          storeId: store.storeId,
          version: await readStoreVersion(env.STORE_HOSTS, store.storeId),
          market: readMarketCookie(request).market,
          url,
        })
      : null;
  if (edge && cacheKey) {
    const kept = await readCachedPage(edge.pages, cacheKey, request.method);
    if (kept) return kept;
  }
  /**
   * Keeps a rendered answer for the next shoppers when it is everyone's: an open store, no
   * draft, nothing set in a cookie.
   *
   * @param response - The answer.
   * @param shown - The store as read.
   * @returns The answer, marked as missed or bypassed.
   */
  const saveForShoppers = (response: Response, shown: PlatformStore): Response => {
    const kept =
      edge !== undefined &&
      cacheKey !== null &&
      request.method === 'GET' &&
      !isStoreShut(shown) &&
      !shown.theme.preview &&
      isPageCacheable(response);
    if (kept) edge.waitUntil(savePageInCache(edge.pages, cacheKey, response));
    response.headers.set('X-Store-Cache', kept ? 'miss' : 'bypass');
    return response;
  };
  try {
    const api = createPlatformApiClient(env, fetcher);
    const pathLocale = readPathLocale(url.pathname);
    const found = await api.readStore(store.storeId, {
      ...readMarketCookie(request),
      ...(pathLocale ? { locale: pathLocale } : {}),
      ...(preview ? { preview: preview.token } : {}),
      ...(access ? { access } : {}),
    });
    if (!found) {
      return await buildPageResponse(request, 'not-found', readVisitorLocale(), 404, context);
    }
    // robots.txt and the sitemaps (P3-09), kept like pages.
    const searchFile = posting ? null : await readSearchEngineFile(api, found, url);
    if (searchFile) {
      return saveForShoppers(
        buildResponse(
          request.method === 'HEAD' ? null : searchFile.body,
          { status: searchFile.status, headers: { 'Content-Type': searchFile.contentType } },
          context,
        ),
        found,
      );
    }
    // A password attempt (P3-06d): the right one sets the cookie and goes back; a wrong or
    // limited one shows the page again, saying why. A store that is open has nothing to ask.
    let attempt: { readonly error: 'wrong' | 'limited'; readonly returnTo: string } | null = null;
    if (posting) {
      const { password, returnTo } = await readPasswordAttempt(request);
      const answer =
        found.locked && !found.closed
          ? await api.requestAccess(
              store.storeId,
              password,
              request.headers.get('CF-Connecting-IP'),
            )
          : null;
      if (answer === 'wrong' || answer === 'limited') {
        attempt = { error: answer, returnTo };
      } else {
        return buildResponse(
          null,
          {
            status: 303,
            headers: {
              Location: answer === null ? '/' : returnTo,
              ...(answer === null
                ? {}
                : { 'Set-Cookie': buildStoreAccessCookie(answer.token, context.secure) }),
            },
          },
          context,
        );
      }
    }
    const route = readStorefrontRoute(url.pathname, found);
    // A cart reminder's link (P4-10): brings the cart back or stops the reminders, then moves on.
    const reminderLink = readCartReminderLink(url.pathname);
    if (reminderLink && !cartPost) {
      if (isStoreShut(found)) {
        return buildResponse(null, { status: 303, headers: { Location: '/' } }, context);
      }
      const followed = await handleCartReminderLink({
        link: reminderLink,
        request,
        locale: route.locale,
        prefix: buildLocalePrefix(route.locale, found),
        store: found,
        cartApi: createCartApiClient(env, fetcher),
        secure: context.secure,
      });
      const moved = buildResponse(
        null,
        { status: 303, headers: { Location: followed.location, 'Cache-Control': 'no-store' } },
        context,
      );
      for (const cookie of followed.cookies) moved.headers.append('Set-Cookie', cookie);
      return moved;
    }
    // A cart form (P4-04): from the store's own pages only, never on a locked store.
    if (cartPost) {
      if (!isSameOriginPost(request, url) || !route.cartAction) {
        return buildResponse(null, { status: 403 }, context);
      }
      if (isStoreShut(found)) {
        return buildResponse(null, { status: 303, headers: { Location: '/' } }, context);
      }
      const result = await handleCartAction({
        request,
        action: route.cartAction,
        locale: route.locale,
        prefix: buildLocalePrefix(route.locale, found),
        store: found,
        cartApi: createCartApiClient(env, fetcher),
        theme: DEFAULT_THEME,
        secure: context.secure,
      });
      const answer =
        result.kind === 'drawer'
          ? buildResponse(
              result.html,
              {
                status: 200,
                headers: {
                  'Content-Type': 'text/html; charset=utf-8',
                  'Cache-Control': 'no-store',
                  [CART_COUNT_HEADER]: String(result.count),
                },
              },
              context,
            )
          : buildResponse(
              null,
              { status: 303, headers: { Location: result.location, 'Cache-Control': 'no-store' } },
              context,
            );
      for (const cookie of result.cookies) answer.headers.append('Set-Cookie', cookie);
      return answer;
    }
    // The checkout, an order's page, and the shopper's account (P4-05, P4-08c), with their
    // forms: from the store's own pages only, never on a locked store.
    let shopperObjects: Readonly<Record<string, unknown>> | undefined;
    let shopperStatus: number | undefined;
    // A card order's page frames its payment app's fields (P5-05, ADR-0030).
    let frameSources: readonly string[] | undefined;
    let cartCount: number | null = null;
    if (
      ((route.page === 'checkout' || route.page === 'order') && checkoutPath) ||
      (route.page === 'account' && accountPath)
    ) {
      if (checkoutPost && !isSameOriginPost(request, url)) {
        return buildResponse(null, { status: 403 }, context);
      }
      if (isStoreShut(found)) {
        return buildResponse(null, { status: 303, headers: { Location: '/' } }, context);
      }
      const accountApi = createAccountApiClient(env, fetcher);
      const checkoutContext = {
        request,
        locale: route.locale,
        prefix: buildLocalePrefix(route.locale, found),
        store: found,
        cartApi: createCartApiClient(env, fetcher),
        checkoutApi: createCheckoutApiClient(env, fetcher),
        accountApi,
        theme: DEFAULT_THEME,
        secure: context.secure,
        readSignedInCustomer: () => readSignedInCustomer(request, accountApi, found.id),
        customerToken: readCustomerSessionCookie(request),
      };
      const result =
        route.page === 'account'
          ? await handleAccountRequest(checkoutContext, route)
          : route.page === 'checkout'
            ? await handleCheckoutRequest(checkoutContext)
            : await handleOrderRequest(checkoutContext, route.handle ?? '', route.orderAction);
      // A card order's payment state, for its page's island (P5-05).
      if (result.kind === 'json') {
        return buildResponse(
          request.method === 'HEAD' ? null : JSON.stringify(result.body),
          {
            status: result.status,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          },
          context,
        );
      }
      if (result.kind === 'redirect') {
        const moved = buildResponse(
          null,
          { status: 303, headers: { Location: result.location, 'Cache-Control': 'no-store' } },
          context,
        );
        for (const cookie of result.cookies) moved.headers.append('Set-Cookie', cookie);
        return moved;
      }
      shopperObjects = result.objects;
      shopperStatus = result.status;
      cartCount = result.cartCount;
      frameSources = result.frameSources;
    }
    if (route.page === 'cart' && !route.cartAction && !isStoreShut(found)) {
      const cartApi = createCartApiClient(env, fetcher);
      const shopper = readCartShopper(request, route.locale, found);
      const cart = await cartApi.readCart(store.storeId, shopper);
      const destination = readCartDestination(url, found);
      const estimate = destination
        ? await cartApi.listShippingRates(store.storeId, shopper, destination)
        : null;
      if (cart) {
        cartCount = cart.itemCount;
        shopperObjects = {
          cart: describeCartForTheme(cart, buildLocalePrefix(route.locale, found)),
          cart_estimate: describeCartEstimate(
            DEFAULT_THEME,
            route.locale,
            found,
            destination,
            estimate && 'ok' in estimate ? estimate.ok : null,
          ),
          cart_notice: readCartNotice(url),
          // Its checkout button opens the checkout in the store's currency only (P4-05).
          cart_checkout: canCartCheckout(cart),
        };
      }
    }
    if (route.page === 'suggest' && !isStoreShut(found)) {
      const suggestions = await buildSearchSuggestions(
        api,
        DEFAULT_THEME,
        found,
        route.locale,
        url,
      );
      return saveForShoppers(
        buildResponse(
          request.method === 'HEAD' ? null : JSON.stringify(suggestions),
          { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
          context,
        ),
        found,
      );
    }
    const page = await renderStorefrontPage(api, DEFAULT_THEME, found, url, {
      previewToken: preview?.token,
      passwordError: attempt?.error,
      passwordReturn: attempt?.returnTo,
      shopperObjects,
      shopperStatus,
    });
    // A path no page answers follows the merchant's redirect, keeping the query (P3-06d).
    if (page.status === 404 && request.method !== 'POST') {
      const redirect = await api.resolveRedirect(store.storeId, url.pathname);
      if (redirect) {
        const location = redirect.location.includes('?')
          ? redirect.location
          : `${redirect.location}${url.search}`;
        return buildResponse(null, { status: 301, headers: { Location: location } }, context);
      }
    }
    // A draft the platform agreed to show: never indexed, framed by the admin alone, and kept
    // in a cookie while the merchant moves around the frame (ADR-0022).
    const previewing = found.theme.preview && preview !== null;
    const pageResponse = buildResponse(
      request.method === 'HEAD' ? null : page.html,
      {
        status: page.status,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Language': page.locale,
          // A locked store's password page is never indexed nor kept (P3-06d).
          ...(isStoreShut(found) ? { 'X-Robots-Tag': 'noindex' } : {}),
          // The preview isolates itself (COEP require-corp, known to every browser; Safari has
          // no `credentialless`) and may be framed cross-origin; its images ask for CORS, which
          // the image service grants to any origin (P3-12, ADR-0022).
          ...(previewing
            ? {
                'X-Robots-Tag': 'noindex',
                'Cross-Origin-Embedder-Policy': 'require-corp',
                'Cross-Origin-Resource-Policy': 'cross-origin',
              }
            : {}),
          ...(previewing && preview.fromAddress
            ? { 'Set-Cookie': buildThemePreviewCookie(preview.token, context.secure) }
            : {}),
        },
      },
      {
        ...context,
        styleHashes: page.styleHashes,
        trackerSources: listTrackerSources(page.trackers),
        ...(previewing && env.ADMIN_ORIGIN ? { frameAncestors: [env.ADMIN_ORIGIN] } : {}),
        ...(frameSources ? { frameSources } : {}),
      },
    );
    if (shopperPath) {
      pageResponse.headers.set('Cache-Control', 'no-store');
      // An order's address holds its token: no other site learns it from a link (P4-05).
      // `same-origin`, not `no-referrer`: with no referrer a browser sends `Origin: null` on
      // the page's own form posts, which the same-origin check refuses.
      if (checkoutPath || accountPath) pageResponse.headers.set('Referrer-Policy', 'same-origin');
      if (cartCount !== null) {
        for (const cookie of buildCartCookies(null, cartCount, context.secure)) {
          pageResponse.headers.append('Set-Cookie', cookie);
        }
      }
    }
    return saveForShoppers(pageResponse, found);
  } catch (error) {
    if (!(error instanceof PlatformApiUnavailableError)) throw error;
    console.error(error.message);
    return buildPageResponse(request, 'unavailable', store.defaultLocale, 503, context, {
      headers: { 'Retry-After': String(RETRY_AFTER_SECONDS) },
    });
  }
}
