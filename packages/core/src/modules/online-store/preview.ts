/**
 * Theme preview tokens (P3-06a, ADR-0022): a short-lived token, signed for one store, that
 * lets the storefront show the theme's draft inside the admin's editor. The API signs and
 * verifies it; the storefront Worker only passes it on.
 * @module online-store
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** How long a preview lasts. */
const PREVIEW_SECONDS = 30 * 60;

/** The token's format version. */
const TOKEN_VERSION = 'v1';

/** The longest token read (anything longer is not one). */
const MAX_TOKEN_LENGTH = 300;

/**
 * Derives the preview key from the server's secret, labelled so a token signed with it is
 * good for nothing else.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The key.
 */
export function createThemePreviewKey(secret: string): Buffer {
  return createHmac('sha256', secret).update('zkzok:theme-preview').digest();
}

/**
 * Signs a token's content.
 *
 * @param key - The preview key.
 * @param content - `v1.<store>.<expires>`.
 * @returns The signature (base64url).
 */
function signPreviewContent(key: Buffer, content: string): string {
  return createHmac('sha256', key).update(content).digest('base64url');
}

/**
 * Creates a preview token for a store, valid for 30 minutes.
 *
 * @param key - The preview key.
 * @param storeId - The store.
 * @param now - The current time.
 * @returns The token and when it expires.
 * @see verifyThemePreviewToken - its check.
 */
export function createThemePreviewToken(
  key: Buffer,
  storeId: string,
  now: Date = new Date(),
): { readonly token: string; readonly expiresAt: Date } {
  const expires = Math.floor(now.getTime() / 1000) + PREVIEW_SECONDS;
  const content = `${TOKEN_VERSION}.${Buffer.from(storeId).toString('base64url')}.${String(expires)}`;
  return {
    token: `${content}.${signPreviewContent(key, content)}`,
    expiresAt: new Date(expires * 1000),
  };
}

/**
 * Tells whether a preview token was signed for this store and has not expired. The
 * signature is compared in constant time.
 *
 * @param key - The preview key.
 * @param token - The token, as received.
 * @param storeId - The store being shown.
 * @param now - The current time.
 * @returns Whether the draft may be shown.
 * @see createThemePreviewToken - the token.
 */
export function verifyThemePreviewToken(
  key: Buffer,
  token: string,
  storeId: string,
  now: Date = new Date(),
): boolean {
  if (token.length > MAX_TOKEN_LENGTH) return false;
  const parts = token.split('.');
  if (parts.length !== 4) return false;
  const [version, store = '', expires = '', signature = ''] = parts;
  if (version !== TOKEN_VERSION || !/^\d{1,12}$/u.test(expires)) return false;
  const expected = Buffer.from(signPreviewContent(key, `${version}.${store}.${expires}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  return (
    Buffer.from(store, 'base64url').toString() === storeId &&
    Number(expires) * 1000 >= now.getTime()
  );
}
