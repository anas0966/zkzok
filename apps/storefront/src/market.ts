/**
 * The shopper's market (P3-05a): read from the `market` cookie, and chosen with
 * `/market?country=SA&return=/path`, which sets the cookie and returns to the page. A link,
 * so the header's picker works without JavaScript; the Worker answers GET only.
 * @module storefront
 */
import { readSafeRedirectPath } from '@zkzok/ui/paths';

/** A market cookie's value: a country code. */
const MARKET_CODE = /^[A-Z]{2}$/u;

/** The address that chooses a market. */
export const MARKET_PATH = '/market';

/** How long a chosen market is kept: a year. */
const MARKET_COOKIE_SECONDS = 365 * 24 * 60 * 60;

/**
 * Reads the market the shopper chose (the `market` cookie). Only a country code is kept; the
 * platform then accepts it only if the store sells there.
 *
 * @param request - The request.
 * @returns The market, if any.
 */
export function readMarketCookie(request: Request): { market?: string } {
  for (const part of (request.headers.get('Cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === 'market' && value !== undefined && MARKET_CODE.test(value))
      return { market: value };
  }
  return {};
}

/**
 * Builds the link that chooses a market and comes back to a page.
 *
 * @param country - The market's country code.
 * @param returnPath - The page to come back to (path and query).
 * @returns `/market?country=…&return=…`.
 * @see readMarketChoice - its answer.
 */
export function buildMarketChoiceUrl(country: string, returnPath: string): string {
  const query = new URLSearchParams({ country, return: returnPath });
  return `${MARKET_PATH}?${query.toString()}`;
}

/**
 * Reads a market choice: the cookie to set (none for a code that is not a country's), and
 * the page to go back to, on this site only (no open redirect).
 *
 * @param url - The `/market` request's URL.
 * @returns The `Set-Cookie` value or null, and the path to return to.
 * @see readSafeRedirectPath - the same rule as the admin's.
 */
export function readMarketChoice(url: URL): {
  readonly cookie: string | null;
  readonly location: string;
} {
  const country = url.searchParams.get('country') ?? '';
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return {
    cookie: MARKET_CODE.test(country)
      ? `market=${country}; Path=/; Max-Age=${String(MARKET_COOKIE_SECONDS)}; SameSite=Lax; HttpOnly${secure}`
      : null,
    location: readSafeRedirectPath(url.searchParams.get('return')),
  };
}
