/**
 * Theme preview tokens (P3-06a, ADR-0022): a short-lived token, signed for one store, that
 * lets the storefront show the theme's draft inside the admin's editor. The API signs and
 * verifies it; the storefront Worker only passes it on.
 * @module online-store
 */
import { createStoreToken, createStoreTokenKey, verifyStoreToken } from './store-tokens.ts';

/** How long a preview lasts. */
const PREVIEW_SECONDS = 30 * 60;

/**
 * Derives the preview key from the server's secret, labelled so a token signed with it is
 * good for nothing else.
 *
 * @param secret - The server's secret (`AUTH_SECRET`).
 * @returns The key.
 * @see createStoreTokenKey - the derivation.
 */
export function createThemePreviewKey(secret: string): Buffer {
  return createStoreTokenKey(secret, 'theme-preview');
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
  return createStoreToken(key, storeId, PREVIEW_SECONDS, '', now);
}

/**
 * Tells whether a preview token was signed for this store and has not expired.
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
  return verifyStoreToken(key, token, storeId, '', now);
}
