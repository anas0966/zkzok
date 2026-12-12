/**
 * Fetching an image from a URL for the server (P2-10, product imports), safe from SSRF: only
 * http(s); every address the host resolves to must be public (no loopback, private,
 * link-local, carrier-grade NAT, documentation, multicast or reserved range, in IPv4 or IPv6,
 * including IPv4 inside IPv6); the connection uses the address that was checked (no DNS
 * rebinding); each redirect is checked again; size and time are limited.
 * @module media
 */
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { MEDIA_LIMITS } from './rules.ts';

/** What a remote fetch may do. */
export interface RemoteFetchOptions {
  /** Allow private and loopback addresses (tests against a local server only). */
  readonly allowPrivateAddresses?: boolean;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly maxRedirects?: number;
}

/** Why a remote fetch was refused. */
export type RemoteFetchProblem =
  | 'invalid_url'
  | 'blocked_address'
  | 'too_many_redirects'
  | 'too_large'
  | 'http_error'
  | 'timeout'
  | 'unreachable';

/** A refused or failed remote fetch, with its reason. */
export class RemoteFetchError extends Error {
  readonly problem: RemoteFetchProblem;

  /**
   * Records why a fetch failed.
   *
   * @param problem - The reason.
   */
  constructor(problem: RemoteFetchProblem) {
    super(problem);
    this.name = 'RemoteFetchError';
    this.problem = problem;
  }
}

/** Ranges a server must never be made to reach. */
const BLOCKED = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv6');
}

/**
 * Tells whether an address is one a server must not reach. IPv4 written inside IPv6
 * (`::ffff:10.0.0.1`) is checked as IPv4.
 *
 * @param address - An IPv4 or IPv6 address.
 * @returns True when blocked (or not an address at all).
 */
export function isBlockedAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/iu.exec(address)?.[1];
  if (mapped) return BLOCKED.check(mapped, 'ipv4');
  const family = isIP(address);
  if (family === 0) return true;
  return BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Builds the DNS lookup the request uses: every resolved address must be allowed, and the
 * connection goes to the first one (the one checked).
 *
 * @param allowPrivate - Allow private addresses (tests).
 * @returns The lookup function.
 */
function createSafeLookup(allowPrivate: boolean): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { all: true, order: 'verbatim' })
      .then((addresses) => {
        const first = addresses[0];
        if (!first) throw new RemoteFetchError('unreachable');
        if (!allowPrivate && addresses.some((entry) => isBlockedAddress(entry.address))) {
          throw new RemoteFetchError('blocked_address');
        }
        if (options.all) callback(null, [first]);
        else callback(null, first.address, first.family);
      })
      .catch((error: unknown) => {
        callback(error instanceof Error ? error : new RemoteFetchError('unreachable'), '', 0);
      });
  };
}

/**
 * Makes one GET request and reads the body up to the limit.
 *
 * @param url - The URL (http or https).
 * @param options - Limits and whether private addresses are allowed.
 * @returns The status, the redirect target if any, the content type and the body.
 */
function requestOnce(
  url: URL,
  options: Required<RemoteFetchOptions>,
): Promise<{ status: number; location: string | null; contentType: string; body: Uint8Array }> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    const request = client.get(
      url,
      {
        lookup: createSafeLookup(options.allowPrivateAddresses),
        timeout: options.timeoutMs,
        headers: { accept: 'image/*', 'user-agent': 'zkzok-import/1.0' },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          response.resume();
          resolve({
            status,
            location: response.headers.location ?? null,
            contentType: '',
            body: new Uint8Array(),
          });
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let refused = false;
        response.on('data', (chunk: Buffer) => {
          if (refused) return;
          size += chunk.byteLength;
          if (size > options.maxBytes) {
            refused = true;
            reject(new RemoteFetchError('too_large'));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => {
          if (refused) return;
          resolve({
            status,
            location: null,
            contentType: response.headers['content-type'] ?? '',
            body: new Uint8Array(Buffer.concat(chunks)),
          });
        });
        response.on('error', reject);
      },
    );
    request.on('timeout', () => {
      request.destroy(new RemoteFetchError('timeout'));
    });
    request.on('error', (error) => {
      reject(error instanceof RemoteFetchError ? error : new RemoteFetchError('unreachable'));
    });
  });
}

/**
 * Fetches a file from a public URL, refusing anything that could reach an internal address.
 *
 * @param address - The URL.
 * @param options - Limits; private addresses are refused unless allowed (tests).
 * @returns The body and its declared content type.
 * @throws RemoteFetchError with the reason.
 */
export async function fetchRemoteFile(
  address: string,
  options: RemoteFetchOptions = {},
): Promise<{ readonly bytes: Uint8Array; readonly contentType: string }> {
  const settings: Required<RemoteFetchOptions> = {
    allowPrivateAddresses: options.allowPrivateAddresses ?? false,
    maxBytes: options.maxBytes ?? MEDIA_LIMITS.maxBytes,
    timeoutMs: options.timeoutMs ?? 15_000,
    maxRedirects: options.maxRedirects ?? 3,
  };
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new RemoteFetchError('invalid_url');
  }
  for (let redirects = 0; ; redirects++) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new RemoteFetchError('invalid_url');
    if (url.username || url.password) throw new RemoteFetchError('invalid_url');
    const literal = url.hostname.replace(/^\[|\]$/gu, '');
    if (isIP(literal) !== 0 && !settings.allowPrivateAddresses && isBlockedAddress(literal)) {
      throw new RemoteFetchError('blocked_address');
    }
    const answer = await requestOnce(url, settings);
    if (answer.location !== null) {
      if (redirects >= settings.maxRedirects) throw new RemoteFetchError('too_many_redirects');
      url = new URL(answer.location, url);
      continue;
    }
    if (answer.status < 200 || answer.status >= 300) throw new RemoteFetchError('http_error');
    return { bytes: answer.body, contentType: answer.contentType };
  }
}
