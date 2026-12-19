/**
 * Handles every storefront request (P3-02): picks the store from the host, redirects to its
 * main host, and renders the page, with the security headers on every response.
 * @module storefront
 */
import { parseAcceptLanguage, resolveLocale, type SupportedLocale } from '@zkzok/i18n/locales';
import { normalizeRequestHost, readStoreHost, type StoreHostTable } from './hosts.ts';
import {
  createPlatformApiClient,
  PlatformApiUnavailableError,
  type PlatformApiEnv,
} from './platform-api.ts';
import { renderPlatformPage, type PlatformPage } from './platform-pages.ts';
import { MARKET_PATH, readMarketChoice, readMarketCookie } from './market.ts';
import { readPathLocale, readStorefrontRoute } from './routes.ts';
import { buildThemePreviewCookie, readThemePreviewToken } from './theme-preview.ts';
import { buildSearchSuggestions } from './suggestions.ts';
import { buildStorefrontSecurityHeaders } from './security-headers.ts';
import { renderStorefrontPage } from './storefront-pages.ts';
import { DEFAULT_THEME } from '../themes/default/index.ts';

/** The Worker's bindings and variables (`wrangler.jsonc`), and the API's (`PlatformApiEnv`). */
export interface StorefrontEnv extends PlatformApiEnv {
  /** Host name → store (Workers KV). */
  readonly STORE_HOSTS: StoreHostTable;
  /** The image service's origin, allowed by the page policy (space-separated when several). */
  readonly IMAGE_ORIGINS?: string;
  /** The admin's origin, the only one that may frame a theme preview (ADR-0022). */
  readonly ADMIN_ORIGIN?: string;
}

/** Seconds a shopper is asked to wait before trying again when the API is down. */
const RETRY_AFTER_SECONDS = 30;

/** Answers load balancers and the test runner, on any host. */
const HEALTH_PATH = '/health/live';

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
 * (P3-05a).
 *
 * @param request - The request.
 * @param env - The Worker's bindings.
 * @param fetcher - The fetch the API client uses (the runtime's; tests pass a fake).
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
): Promise<Response> {
  const url = new URL(request.url);
  const context = {
    secure: url.protocol === 'https:',
    imageOrigins: (env.IMAGE_ORIGINS ?? '').split(' ').filter(Boolean),
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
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
  if (url.pathname === MARKET_PATH) {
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
  try {
    const api = createPlatformApiClient(env, fetcher);
    const pathLocale = readPathLocale(url.pathname);
    const preview = readThemePreviewToken(request, url);
    const found = await api.readStore(store.storeId, {
      ...readMarketCookie(request),
      ...(pathLocale ? { locale: pathLocale } : {}),
      ...(preview ? { preview: preview.token } : {}),
    });
    if (!found) {
      return await buildPageResponse(request, 'not-found', readVisitorLocale(), 404, context);
    }
    const route = readStorefrontRoute(url.pathname, found);
    if (route.page === 'suggest') {
      const suggestions = await buildSearchSuggestions(
        api,
        DEFAULT_THEME,
        found,
        route.locale,
        url,
      );
      return buildResponse(
        request.method === 'HEAD' ? null : JSON.stringify(suggestions),
        { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
        context,
      );
    }
    const page = await renderStorefrontPage(api, DEFAULT_THEME, found, url, preview?.token);
    // A draft the platform agreed to show: never indexed, framed by the admin alone, and kept
    // in a cookie while the merchant moves around the frame (ADR-0022).
    const previewing = found.theme.preview && preview !== null;
    return buildResponse(
      request.method === 'HEAD' ? null : page.html,
      {
        status: page.status,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Language': page.locale,
          // The admin isolates itself (COEP require-corp), so its frame must opt in; images
          // then load without credentials, which they never need.
          ...(previewing
            ? {
                'X-Robots-Tag': 'noindex',
                'Cross-Origin-Embedder-Policy': 'credentialless',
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
        ...(previewing && env.ADMIN_ORIGIN ? { frameAncestors: [env.ADMIN_ORIGIN] } : {}),
      },
    );
  } catch (error) {
    if (!(error instanceof PlatformApiUnavailableError)) throw error;
    console.error(error.message);
    return buildPageResponse(request, 'unavailable', store.defaultLocale, 503, context, {
      headers: { 'Retry-After': String(RETRY_AFTER_SECONDS) },
    });
  }
}
