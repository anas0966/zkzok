/**
 * The request's cookies (P3-05a market, P3-06a preview, P3-06d store access): one value by
 * name, read the same way everywhere.
 * @module storefront
 */

/**
 * Reads a cookie's value.
 *
 * @param request - The request.
 * @param name - The cookie.
 * @param shape - The values accepted; anything else counts as absent.
 * @returns The value, or undefined.
 */
export function readRequestCookie(
  request: Request,
  name: string,
  shape: RegExp,
): string | undefined {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [key, value] = part.trim().split('=');
    if (key === name && value !== undefined && shape.test(value)) return value;
  }
  return undefined;
}
