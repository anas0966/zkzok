/**
 * A password-protected store in the Worker (P3-06d): the visitor's access token in its
 * cookie, and the cookie the right password sets. The platform signs and checks the token;
 * the Worker only keeps and passes it on.
 * @module storefront
 */
import { readRequestCookie } from './cookies.ts';

/** The cookie that keeps a visitor let in. */
const ACCESS_COOKIE = 'store_access';

/** How long the cookie lasts: the token's own 30 days. */
const ACCESS_COOKIE_SECONDS = 30 * 24 * 60 * 60;

/** What a token looks like (`v1.<store>.<expires>.<signature>`); anything else is ignored. */
const TOKEN_SHAPE = /^v1\.[\w-]{1,100}\.\w{1,20}\.[\w-]{1,100}$/u;

/**
 * Reads the visitor's access token from its cookie.
 *
 * @param request - The request.
 * @returns The token, or undefined.
 */
export function readStoreAccessToken(request: Request): string | undefined {
  return readRequestCookie(request, ACCESS_COOKIE, TOKEN_SHAPE);
}

/**
 * Builds the cookie the right password sets: this store's host only, never read by scripts,
 * sent on links from elsewhere (`Lax`), and over HTTPS only where the store is.
 *
 * @param token - The access token.
 * @param secure - Whether the request came over HTTPS.
 * @returns The `Set-Cookie` value.
 */
export function buildStoreAccessCookie(token: string, secure: boolean): string {
  return `${ACCESS_COOKIE}=${token}; Path=/; Max-Age=${String(ACCESS_COOKIE_SECONDS)}; HttpOnly; ${secure ? 'Secure; ' : ''}SameSite=Lax`;
}
