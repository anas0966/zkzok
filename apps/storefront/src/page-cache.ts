/**
 * The page cache (P3-07, ADR-0025): a store's pages are kept at the edge under a key that
 * holds the store's version, read from `STORE_HOSTS` (Workers KV). Any change the store's
 * pages show gives the store a new version (the platform's worker posts it here), so its old
 * pages are never read again and expire within the hour.
 * @module storefront
 */
import type { StoreHostTable } from './hosts.ts';

/** The edge cache: Cloudflare's `caches.default`, or a map in tests. */
export interface PageCache {
  /**
   * Reads a kept response.
   *
   * @param key - The page's key.
   * @returns The response, or undefined.
   */
  match(key: string): Promise<Response | undefined>;
  /**
   * Keeps a response under a key.
   *
   * @param key - The page's key.
   * @param response - The response (its `Cache-Control` says how long).
   */
  put(key: string, response: Response): Promise<void>;
}

/** The store table, which also holds each store's version. */
export interface StoreVersionTable extends StoreHostTable {
  /**
   * Writes a key.
   *
   * @param key - The key.
   * @param value - The value, as JSON text.
   */
  put(key: string, value: string): Promise<void>;
}

/** The longest a page is kept, should a version never come (ADR-0025): one hour. */
const PAGE_CACHE_SECONDS = 3600;

/** Seconds the edge may keep a store's version before reading KV again. */
const VERSION_CACHE_SECONDS = 30;

/** A version, as the platform makes it (`createStoreCacheVersion`). */
const VERSION_SHAPE = /^[0-9a-f]{16}$/u;

/** Store ids are UUIDs. */
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** The address the platform posts versions to. */
export const CACHE_VERSIONS_PATH = '/_platform/cache-versions';

/** The most versions one request may carry (`list_storefront_changes` sends 500 at most). */
const MAX_VERSIONS = 500;

/** The largest request body read: 500 versions fit well within it. */
const MAX_BODY_BYTES = 65_536;

/**
 * The table key of a store's version.
 *
 * @param storeId - The store.
 * @returns The key, e.g. `version:0190…`.
 * @see buildStoreHostKey - the hosts' keys, in the same table.
 */
export function buildStoreVersionKey(storeId: string): string {
  return `version:${storeId}`;
}

/**
 * Reads a store's version; a store that never changed since the cache began has `0`.
 *
 * @param table - The `STORE_HOSTS` namespace.
 * @param storeId - The store.
 * @returns The version.
 */
export async function readStoreVersion(table: StoreHostTable, storeId: string): Promise<string> {
  const value = await table.get(buildStoreVersionKey(storeId), {
    type: 'json',
    cacheTtl: VERSION_CACHE_SECONDS,
  });
  return typeof value === 'string' && VERSION_SHAPE.test(value) ? value : '0';
}

/**
 * Builds a page's cache key from all that changes the page: the store and its version, the
 * shopper's market, the path (with its language) and the query, sorted. Nothing else of the
 * request is used, so nothing else may change the page (ADR-0025).
 *
 * @param parts - The store, its version, the market cookie's country, and the address.
 * @param parts.storeId - The store (from the host table, never the `Host` header).
 * @param parts.version - Its version.
 * @param parts.market - The shopper's market, if chosen.
 * @param parts.url - The page's address.
 * @returns The key, an address only this cache uses.
 */
export function buildPageCacheKey(parts: {
  readonly storeId: string;
  readonly version: string;
  readonly market: string | undefined;
  readonly url: URL;
}): string {
  const query = new URLSearchParams(parts.url.searchParams);
  query.sort();
  const search = query.toString();
  return `https://page-cache.invalid/${parts.storeId}/${parts.version}/${parts.market ?? '-'}${parts.url.pathname}${search ? `?${search}` : ''}`;
}

/**
 * Tells whether a rendered response may be kept: a page or suggestions (200 or 404) that sets
 * no cookie. The caller also leaves out locked stores, previews and visitors let in.
 *
 * @param response - The response.
 * @returns Whether to keep it.
 */
export function isPageCacheable(response: Response): boolean {
  return (
    (response.status === 200 || response.status === 404) && !response.headers.has('set-cookie')
  );
}

/**
 * Keeps a copy of a response for an hour; the shopper's copy keeps its own headers.
 *
 * @param cache - The edge cache.
 * @param key - The page's key.
 * @param response - The response (its body is not read).
 * @returns Resolves once kept.
 */
export async function savePageInCache(
  cache: PageCache,
  key: string,
  response: Response,
): Promise<void> {
  const kept = new Response(response.clone().body, response);
  kept.headers.set('Cache-Control', `public, max-age=${String(PAGE_CACHE_SECONDS)}`);
  await cache.put(key, kept);
}

/**
 * Reads a kept page for a shopper: the browser must not keep it (the version decides
 * freshness), a HEAD request gets the headers alone, and it says it came from the cache.
 *
 * @param cache - The edge cache.
 * @param key - The page's key.
 * @param method - `GET` or `HEAD`.
 * @returns The page, or undefined.
 */
export async function readCachedPage(
  cache: PageCache,
  key: string,
  method: string,
): Promise<Response | undefined> {
  const kept = await cache.match(key);
  if (!kept) return undefined;
  const page = new Response(method === 'HEAD' ? null : kept.body, kept);
  page.headers.set('Cache-Control', 'no-store');
  page.headers.set('X-Store-Cache', 'hit');
  return page;
}

/**
 * Compares two texts in a time that does not depend on where they differ.
 *
 * @param given - The text received.
 * @param expected - The secret.
 * @returns Whether they are equal.
 */
function isSameSecret(given: string, expected: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(given);
  const b = encoder.encode(expected);
  let difference = a.length ^ b.length;
  for (let index = 0; index < b.length; index++) difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  return difference === 0;
}

/**
 * Reads the versions a request carries, or nothing when any of them is malformed.
 *
 * @param body - The parsed JSON.
 * @returns The versions, or null.
 */
function readVersionList(body: unknown): { storeId: string; version: string }[] | null {
  const versions = (body as { versions?: unknown } | null)?.versions;
  if (!Array.isArray(versions) || versions.length > MAX_VERSIONS) return null;
  const valid = versions.flatMap((entry: unknown) => {
    const { storeId, version } = (entry ?? {}) as Record<string, unknown>;
    return typeof storeId === 'string' &&
      STORE_ID.test(storeId) &&
      typeof version === 'string' &&
      VERSION_SHAPE.test(version)
      ? [{ storeId, version }]
      : [];
  });
  return valid.length === versions.length ? valid : null;
}

/**
 * Takes new store versions from the platform's worker (`publishStorefrontVersions`): POST
 * with the shared `CACHE_TOKEN`, a small JSON body, store ids and versions of the right
 * shape. Without a token configured the address does not exist.
 *
 * @param request - The request.
 * @param table - The `STORE_HOSTS` namespace.
 * @param token - `CACHE_TOKEN`, if configured.
 * @returns 204 once written; 404, 405, 401, 413 or 400 otherwise.
 * @see readStoreVersion - the reader.
 */
export async function handleCacheVersionsRequest(
  request: Request,
  table: StoreVersionTable,
  token: string | undefined,
): Promise<Response> {
  if (!token) return new Response(null, { status: 404 });
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  }
  const given = request.headers.get('authorization') ?? '';
  if (!isSameSecret(given, `Bearer ${token}`)) return new Response(null, { status: 401 });
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
  let versions: { storeId: string; version: string }[] | null;
  try {
    versions = readVersionList(JSON.parse(text));
  } catch {
    versions = null;
  }
  if (!versions) return new Response(null, { status: 400 });
  await Promise.all(
    versions.map((entry) =>
      table.put(buildStoreVersionKey(entry.storeId), JSON.stringify(entry.version)),
    ),
  );
  return new Response(null, { status: 204 });
}
