/**
 * The store in a browser for the end-to-end tests (P3-04a, P4-05): every request to a seeded
 * store's host goes to the local Worker with that host, and a form's 303 is followed with its
 * cookies.
 * @module storefront
 */
import type { APIResponse, Page, Route } from '@playwright/test';
import { collectPolicyViolations } from '@zkzok/testing';
import themeAr from '../themes/default/locales/ar.json' with { type: 'json' };
import themeEn from '../themes/default/locales/en.json' with { type: 'json' };

/** The theme's texts by language, for the tests to find what a shopper reads. */
export const THEME_TEXT = { ar: themeAr, en: themeEn } as const;

/** Where `wrangler dev` serves the storefront. */
export const WORKER = 'http://127.0.0.1:4330';

/**
 * Fetches a store request from the local Worker on the store's host. A cart form's 303 is
 * followed here, with the cookies it sets, and the browser gets the page it leads to with
 * those cookies: the headless Chromium shell does not show a page reached through a
 * redirect that a route fulfilled.
 *
 * @param route - The intercepted request.
 * @param host - The store's host.
 * @returns What to fulfill it with.
 */
async function fetchStoreResponse(
  route: Route,
  host: string,
): Promise<{ response: APIResponse; headers?: Record<string, string> }> {
  const url = new URL(route.request().url());
  const headers: Record<string, string> = { ...route.request().headers(), host };
  const response = await route.fetch({
    url: `${WORKER}${url.pathname}${url.search}`,
    headers,
    maxRedirects: 0,
  });
  const location = response.headers()['location'];
  if (response.status() !== 303 || !location?.startsWith('/')) return { response };
  const setCookies = response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value);
  const jar = new Map<string, string>();
  const sent: string = headers['cookie'] ?? '';
  for (const part of sent.split(';')) {
    const [name, value] = part.trim().split('=');
    if (name && value !== undefined) jar.set(name, value);
  }
  for (const cookie of setCookies) {
    const [name, value] = (cookie.split(';')[0] ?? '').split('=');
    if (name && value !== undefined) jar.set(name, value);
  }
  // The follow-up is a GET: the form's body headers go.
  const rest = Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name !== 'content-type' && name !== 'content-length',
    ),
  );
  const next = await route.fetch({
    url: `${WORKER}${location}`,
    method: 'GET',
    headers: { ...rest, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') },
    maxRedirects: 0,
  });
  return {
    response: next,
    headers: { ...next.headers(), 'set-cookie': setCookies.join('\n') },
  };
}

/**
 * Opens the store's pages in the browser: every request to its host goes to the local Worker
 * with that host, as a DNS record would send it (no browser needs to resolve `*.localhost`).
 * Content-Security-Policy violations are collected from the first script.
 *
 * @param page - The test page.
 * @param host - The store's host.
 * @returns The violations so far.
 */
export async function openStore(page: Page, host: string): Promise<() => Promise<string[]>> {
  await page.route(`http://${host}/**`, async (route) => {
    try {
      await route.fulfill(await fetchStoreResponse(route, host));
    } catch (error) {
      // The page moved on (a filter submitted, a link followed), or the test ended, while this
      // request was in flight: its response is gone, and nothing waits for it.
      if (!(error instanceof Error && /disposed|closed|cancel|ended/iu.test(error.message)))
        throw error;
    }
  });
  return collectPolicyViolations(page);
}
