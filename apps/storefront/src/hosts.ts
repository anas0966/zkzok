/**
 * Which store a request is for: the host name, normalized, looked up in the `STORE_HOSTS`
 * table (Workers KV, ADR-0020). Nothing else in the request (no `X-Forwarded-Host`) counts.
 * @module storefront
 */
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n/locales';

/** The minimal part of a KV namespace the storefront reads; tests pass a map-backed one. */
export interface StoreHostTable {
  /**
   * Reads a key as JSON.
   *
   * @param key - The key.
   * @param options - JSON type and how long the edge may keep the value.
   * @returns The value, or null when absent.
   */
  get(key: string, options: { type: 'json'; cacheTtl?: number }): Promise<unknown>;
}

/** A host's row: the store it serves, the store's main host, and its default language. */
export interface StoreHostRecord {
  /** The store. */
  readonly storeId: string;
  /** Where the store lives; any other host of the store redirects there. */
  readonly primaryHost: string;
  /** The language pages open in. */
  readonly defaultLocale: SupportedLocale;
}

/** Longest DNS name (RFC 1035). */
const MAX_HOST_LENGTH = 253;

/** A DNS name: labels of letters, digits and inner hyphens (punycode for others). */
const HOST_NAME =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/u;

/** An IPv4 address; IPv6 hosts arrive in brackets and fail `HOST_NAME`. */
const IPV4_ADDRESS = /^\d{1,3}(?:\.\d{1,3}){3}$/u;

/** Seconds the edge may keep a host's row before reading KV again. */
const HOST_CACHE_SECONDS = 60;

/** Store ids are UUIDs (v7 in the platform). */
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Normalizes a request's host name for lookup: lower case, no trailing dot. Addresses and
 * malformed names have no store.
 *
 * @param hostname - The host of the request URL (`URL.hostname`, without port).
 * @returns The normalized host, or null when no store can live there.
 */
export function normalizeRequestHost(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/\.$/u, '');
  if (host.length === 0 || host.length > MAX_HOST_LENGTH) return null;
  if (IPV4_ADDRESS.test(host) || !HOST_NAME.test(host)) return null;
  return host;
}

/**
 * The table key of a host.
 *
 * @param host - A normalized host (`normalizeRequestHost`).
 * @returns The key, e.g. `host:shop.example.com`.
 * @see readStoreHost - reads it.
 */
export function buildStoreHostKey(host: string): string {
  return `host:${host}`;
}

/**
 * Checks a row read from the table. A malformed row counts as absent rather than failing
 * the request.
 *
 * @param value - The parsed JSON.
 * @returns The row, or null.
 */
function readStoreHostRecord(value: unknown): StoreHostRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  const { storeId, primaryHost, defaultLocale } = row;
  if (typeof storeId !== 'string' || !STORE_ID.test(storeId)) return null;
  if (typeof primaryHost !== 'string' || normalizeRequestHost(primaryHost) !== primaryHost)
    return null;
  if (typeof defaultLocale !== 'string' || !isSupportedLocale(defaultLocale)) return null;
  return { storeId, primaryHost, defaultLocale };
}

/**
 * Reads the store a host serves.
 *
 * @param table - The `STORE_HOSTS` namespace.
 * @param host - A normalized host (`normalizeRequestHost`).
 * @returns Its row, or null when the host is not a store's (or its row is malformed).
 * @see buildStoreHostKey - the key.
 */
export async function readStoreHost(
  table: StoreHostTable,
  host: string,
): Promise<StoreHostRecord | null> {
  const value = await table.get(buildStoreHostKey(host), {
    type: 'json',
    cacheTtl: HOST_CACHE_SECONDS,
  });
  return readStoreHostRecord(value);
}

/** A store's hosts as the platform sends them (P3-08a, ADR-0026). */
export interface StoreHostList {
  /** The host every other one leads to; empty for a store not public. */
  readonly primaryHost: string;
  readonly defaultLocale: string;
  /** All of its hosts: its free address and its active own domains; none when not public. */
  readonly hosts: readonly string[];
}

/** The part of the table that hosts are written to. */
interface WritableHostTable extends StoreHostTable {
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * The table key of a store's last host list, to find hosts it no longer has.
 *
 * @param storeId - The store.
 * @returns The key, e.g. `hosts:0190…`.
 */
function buildStoreHostListKey(storeId: string): string {
  return `hosts:${storeId}`;
}

/**
 * Writes a store's hosts (ADR-0026): each one's row, all leading to the primary host, and
 * removes the rows of hosts it no longer has, unless another store holds them by now.
 *
 * @param table - The `STORE_HOSTS` namespace.
 * @param storeId - The store.
 * @param list - Its hosts (none for a store not public).
 * @returns Resolves once written.
 * @see readStoreHost - the reader.
 */
export async function writeStoreHosts(
  table: WritableHostTable,
  storeId: string,
  list: StoreHostList,
): Promise<void> {
  const previous = await table.get(buildStoreHostListKey(storeId), { type: 'json' });
  const before = Array.isArray(previous)
    ? previous.filter((host): host is string => typeof host === 'string')
    : [];
  for (const host of before.filter((entry) => !list.hosts.includes(entry))) {
    const row = readStoreHostRecord(await table.get(buildStoreHostKey(host), { type: 'json' }));
    if (row?.storeId === storeId) await table.delete(buildStoreHostKey(host));
  }
  for (const host of list.hosts) {
    await table.put(
      buildStoreHostKey(host),
      JSON.stringify({
        storeId,
        primaryHost: list.primaryHost,
        defaultLocale: list.defaultLocale,
      }),
    );
  }
  await table.put(buildStoreHostListKey(storeId), JSON.stringify(list.hosts));
}
