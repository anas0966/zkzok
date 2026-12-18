/**
 * A theme preview in the Worker (P3-06a, ADR-0022): the token comes from the editor's frame
 * address (`?preview_theme=`) or, while the merchant moves around the frame, from a cookie.
 * The Worker never checks it: the platform does, and answers whether the draft is shown.
 * @module storefront
 */

/** The address parameter that opens a preview. */
const PREVIEW_PARAM = 'preview_theme';

/** The cookie that keeps it while the merchant moves around the frame. */
const PREVIEW_COOKIE = 'theme_preview';

/** A token's shape (`v1.<store>.<expires>.<signature>`), so nothing else is passed on. */
const TOKEN_SHAPE = /^[\w.-]{1,300}$/u;

/** How long the cookie keeps a preview: as long as the token. */
const PREVIEW_COOKIE_SECONDS = 30 * 60;

/**
 * Reads a preview token: the address's first, else the cookie's.
 *
 * @param request - The request.
 * @param url - Its URL.
 * @returns The token and whether it came from the address, or null.
 */
export function readThemePreviewToken(
  request: Request,
  url: URL,
): { readonly token: string; readonly fromAddress: boolean } | null {
  const fromAddress = url.searchParams.get(PREVIEW_PARAM);
  if (fromAddress !== null) {
    return TOKEN_SHAPE.test(fromAddress) ? { token: fromAddress, fromAddress: true } : null;
  }
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === PREVIEW_COOKIE && value !== undefined && TOKEN_SHAPE.test(value)) {
      return { token: value, fromAddress: false };
    }
  }
  return null;
}

/**
 * Builds the cookie that keeps a preview inside the admin's frame: partitioned and cross-site
 * over HTTPS (the frame is another site), plain `Lax` over local HTTP.
 *
 * @param token - The token.
 * @param secure - Whether the request came over HTTPS.
 * @returns The `Set-Cookie` value.
 */
export function buildThemePreviewCookie(token: string, secure: boolean): string {
  const site = secure ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax';
  return `${PREVIEW_COOKIE}=${token}; Path=/; Max-Age=${String(PREVIEW_COOKIE_SECONDS)}; HttpOnly; ${site}`;
}
