/**
 * A password-protected store (P3-06d): the password kept as a salted scrypt hash, checked in
 * constant time, and the access token a visitor gets for it. The token is bound to the hash,
 * so a new password ends every earlier access.
 * @module online-store
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createStoreToken, createStoreTokenKey, verifyStoreToken } from './store-tokens.ts';

/** scrypt, as a promise. */
const runScrypt = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/** scrypt's cost: 2^15 rounds, as OWASP suggests for interactive logins. */
const SCRYPT_OPTIONS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

/** The hash's length in bytes. */
const HASH_BYTES = 32;

/** How long a visitor stays let in. */
const ACCESS_SECONDS = 30 * 24 * 60 * 60;

/**
 * Derives the access key from the server's secret.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The key.
 * @see createStoreTokenKey - the derivation.
 */
export function createStoreAccessKey(secret: string): Buffer {
  return createStoreTokenKey(secret, 'store-access');
}

/**
 * Hashes a store's password with a fresh salt.
 *
 * @param password - The password.
 * @returns `scrypt$<N>$<r>$<p>$<salt>$<hash>` (base64url parts).
 * @see verifyStorePassword - its check.
 */
export async function hashStorePassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await runScrypt(password, salt, HASH_BYTES, SCRYPT_OPTIONS);
  const { N, r, p } = SCRYPT_OPTIONS;
  return ['scrypt', N, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/**
 * Tells whether a password matches a stored hash, in constant time.
 *
 * @param password - The password tried.
 * @param stored - The stored hash.
 * @returns Whether it matches (false for a malformed hash).
 * @see hashStorePassword - the hash.
 */
export async function verifyStorePassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt = '', hash = ''] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !r || !p) return false;
  const expected = Buffer.from(hash, 'base64url');
  if (expected.length !== HASH_BYTES) return false;
  const given = await runScrypt(password, Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT_OPTIONS.maxmem,
  });
  return timingSafeEqual(given, expected);
}

/**
 * Creates a visitor's access token for a store, bound to its password's hash.
 *
 * @param key - The access key.
 * @param storeId - The store.
 * @param passwordHash - The password's stored hash.
 * @returns The token and when it expires (30 days).
 * @see verifyStoreAccessToken - its check.
 */
export function createStoreAccessToken(
  key: Buffer,
  storeId: string,
  passwordHash: string,
): { readonly token: string; readonly expiresAt: Date } {
  return createStoreToken(key, storeId, ACCESS_SECONDS, passwordHash);
}

/**
 * Tells whether an access token lets a visitor into the store with its current password.
 *
 * @param key - The access key.
 * @param token - The token, as received.
 * @param storeId - The store.
 * @param passwordHash - The password's stored hash now.
 * @returns Whether the visitor may enter.
 * @see createStoreAccessToken - the token.
 */
export function verifyStoreAccessToken(
  key: Buffer,
  token: string,
  storeId: string,
  passwordHash: string,
): boolean {
  return verifyStoreToken(key, token, storeId, passwordHash);
}
