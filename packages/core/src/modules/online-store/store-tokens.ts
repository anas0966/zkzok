/**
 * Signed store tokens (P3-06a previews, P3-06d password access): a token for one store,
 * expiring, signed with a key derived for one purpose, and optionally bound to a secret
 * value it does not carry (an access token to the store's password, so changing the password
 * ends every access). The API signs and verifies; the storefront Worker only passes tokens on.
 * @module online-store
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** The tokens' format version. */
const TOKEN_VERSION = 'v1';

/** The longest token read (anything longer is not one). */
const MAX_TOKEN_LENGTH = 300;

/**
 * Derives a key from the server's secret for one purpose, so a token signed with it is good
 * for nothing else.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @param purpose - What the key signs (`theme-preview`, `store-access`).
 * @returns The key.
 */
export function createStoreTokenKey(secret: string, purpose: string): Buffer {
  return createHmac('sha256', secret).update(`zkzok:${purpose}`).digest();
}

/**
 * Signs a token's content with what it is bound to.
 *
 * @param key - The purpose's key.
 * @param content - `v1.<store>.<expires>`.
 * @param binding - The value the token is bound to (`''` for none).
 * @returns The signature (base64url).
 */
function signStoreTokenContent(key: Buffer, content: string, binding: string): string {
  return createHmac('sha256', key).update(`${content}\n${binding}`).digest('base64url');
}

/**
 * Creates a token for a store.
 *
 * @param key - The purpose's key.
 * @param storeId - The store.
 * @param seconds - How long it lasts.
 * @param binding - The value it is bound to (`''` for none).
 * @param now - The current time.
 * @returns The token and when it expires.
 * @see verifyStoreToken - its check.
 */
export function createStoreToken(
  key: Buffer,
  storeId: string,
  seconds: number,
  binding = '',
  now: Date = new Date(),
): { readonly token: string; readonly expiresAt: Date } {
  const expires = Math.floor(now.getTime() / 1000) + seconds;
  const content = `${TOKEN_VERSION}.${Buffer.from(storeId).toString('base64url')}.${String(expires)}`;
  return {
    token: `${content}.${signStoreTokenContent(key, content, binding)}`,
    expiresAt: new Date(expires * 1000),
  };
}

/**
 * Tells whether a token was signed for this store and this binding, and has not expired. The
 * signature is compared in constant time.
 *
 * @param key - The purpose's key.
 * @param token - The token, as received.
 * @param storeId - The store.
 * @param binding - The value it must be bound to (`''` for none).
 * @param now - The current time.
 * @returns Whether it is good.
 * @see createStoreToken - the token.
 */
export function verifyStoreToken(
  key: Buffer,
  token: string,
  storeId: string,
  binding = '',
  now: Date = new Date(),
): boolean {
  if (token.length > MAX_TOKEN_LENGTH) return false;
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const [version, store = '', expires = '', signature = ''] = parts;
  if (version !== TOKEN_VERSION || !/^\d{1,12}$/u.test(expires)) return false;
  const expected = Buffer.from(
    signStoreTokenContent(key, `${version}.${store}.${expires}`, binding),
  );
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return (
    Buffer.from(store, 'base64url').toString() === storeId &&
    Number(expires) * 1000 >= now.getTime()
  );
}
