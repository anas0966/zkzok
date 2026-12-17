/**
 * Handles every storefront request (P3-02): picks the store from the host, redirects to its
 * main host, and renders the page, with the security headers on every response.
 * @module storefront
 */
import { parseAcceptLanguage, resolveLocale, type SupportedLocale } from '@zkzok/i18n/locales';
import { normalizeRequestHost, readStoreHost, type StoreHostTable } from './hosts.ts';
import { renderPlatformPage, type PlatformPage } from './platform-pages.ts';
import { buildStorefrontSecurityHeaders } from './security-headers.ts';

/** The Worker's bindings and variables (`wrangler.jsonc`). */
export interface StorefrontEnv {
  /** Host name → store (Workers KV). */
  readonly STORE_HOSTS: StoreHostTable;
  /** The image service's origin, allowed by the page policy (space-separated when several). */
  readonly IMAGE_ORIGINS?: string;
}

/** Answers load balancers and the test runner, on any host. */
const HEALTH_PATH = '/health/live';

/**
 * Builds a response with the security headers, never cached until the cache task (P3-07)
 * gives pages their keys.
 *
 * @param body - The body, or null.
 * @param init - Status and extra headers.
 * @param context - Whether the request was HTTPS, and the image origins.
 * @returns The response.
 */
function buildResponse(
  body: string | null,
  init: { readonly status: number; readonly headers?: Readonly<Record<string, string>> },
  context: { readonly secure: boolean; readonly imageOrigins: readonly string[] },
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
 * @returns The response.
 */
async function buildPageResponse(
  request: Request,
  page: PlatformPage,
  locale: SupportedLocale,
  status: number,
  context: { readonly secure: boolean; readonly imageOrigins: readonly string[] },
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
      },
    },
    context,
  );
}

/**
 * Handles a storefront request. The store comes from the request URL's host alone; headers
 * such as `X-Forwarded-Host` are ignored. Unknown hosts get a 404 that says nothing about
 * other stores; a store's other hosts redirect (301) to its main one.
 *
 * @param request - The request.
 * @param env - The Worker's bindings.
 * @returns The response.
 * @see normalizeRequestHost - the host rules.
 * @see readStoreHost - the lookup.
 * @see renderPlatformPage - the pages.
 */
export async function handleStorefrontRequest(
  request: Request,
  env: StorefrontEnv,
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
  if (!store) {
    const locale = resolveLocale(parseAcceptLanguage(request.headers.get('Accept-Language') ?? ''));
    return buildPageResponse(request, 'not-found', locale, 404, context);
  }
  if (store.primaryHost !== host) {
    // Only the path and query come from the request, so the target host is always the table's.
    const target = `${url.protocol}//${store.primaryHost}${url.port ? `:${url.port}` : ''}${url.pathname}${url.search}`;
    return buildResponse(null, { status: 301, headers: { Location: target } }, context);
  }
  return buildPageResponse(request, 'coming-soon', store.defaultLocale, 200, context);
}
