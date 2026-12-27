/**
 * The store in a browser for the end-to-end tests (P3-04a, P4-05): every request to a seeded
 * store's host goes to the local Worker with that host, and a form's redirects are followed
 * with their cookies; the checkout's form filled as a shopper would (P5-05: shared by the
 * checkout's tests).
 * @module storefront
 */
import { randomInt } from 'node:crypto';
import { expect, type APIResponse, type Page, type Route } from '@playwright/test';
import { collectPolicyViolations } from '@zkzok/testing';
import themeAr from '../themes/default/locales/ar.json' with { type: 'json' };
import themeEn from '../themes/default/locales/en.json' with { type: 'json' };

/** The theme's texts by language, for the tests to find what a shopper reads. */
export const THEME_TEXT = { ar: themeAr, en: themeEn } as const;

/** Where `wrangler dev` serves the storefront. */
export const WORKER = 'http://127.0.0.1:4330';

/** The most redirects a store request follows (a form, then a page that sends on again). */
const MAX_REDIRECTS = 5;

/**
 * Reads cookies into a jar, the later ones winning: the pairs of a `Cookie` header, or
 * `Set-Cookie` values, where `Max-Age=0` takes the cookie out.
 *
 * @param jar - The cookies so far, updated in place.
 * @param cookies - `name=value` pairs, each possibly followed by its attributes.
 */
function applyCookies(jar: Map<string, string>, cookies: readonly string[]): void {
  for (const cookie of cookies) {
    const [pair = '', ...attributes] = cookie.split(';');
    const [name, value] = pair.trim().split('=');
    if (!name || value === undefined) continue;
    if (attributes.some((attribute) => /^\s*max-age=0\s*$/iu.test(attribute))) jar.delete(name);
    else jar.set(name, value);
  }
}

/**
 * Fetches a store request from the local Worker on the store's host. A form's 303, and any
 * redirect the page it leads to sends on, is followed here with the cookies each sets, and
 * the browser gets the last page with all of them: the headless Chromium shell does not show
 * a page reached through a redirect that a route fulfilled, and WebKit refuses to fulfill one.
 * The headers are all of the request's (`allHeaders`): WebKit leaves its cookies out of the rest.
 *
 * @param route - The intercepted request.
 * @param host - The store's host.
 * @param jar - The store's cookies, kept here as well as in the browser: WebKit does not
 *   store a cookie that comes in a fulfilled response.
 * @returns What to fulfill it with.
 */
async function fetchStoreResponse(
  route: Route,
  host: string,
  jar: Map<string, string>,
): Promise<{ response: APIResponse; headers?: Record<string, string> }> {
  const url = new URL(route.request().url());
  const headers: Record<string, string> = { ...(await route.request().allHeaders()), host };
  applyCookies(jar, (headers['cookie'] ?? '').split(';'));
  const readCookieHeader = (): string =>
    [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  if (jar.size > 0) headers['cookie'] = readCookieHeader();
  let response = await route.fetch({
    url: `${WORKER}${url.pathname}${url.search}`,
    headers,
    maxRedirects: 0,
  });
  const setCookies: string[] = [];
  // The follow-ups are GETs: the form's body headers go.
  const rest = Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => name !== 'content-type' && name !== 'content-length',
    ),
  );
  for (let hops = 0; hops < MAX_REDIRECTS; hops += 1) {
    const location = response.headers()['location'];
    if (response.status() < 300 || response.status() > 399 || !location?.startsWith('/')) break;
    const set = response
      .headersArray()
      .filter((header) => header.name.toLowerCase() === 'set-cookie')
      .map((header) => header.value);
    setCookies.push(...set);
    applyCookies(jar, set);
    response = await route.fetch({
      url: `${WORKER}${location}`,
      method: 'GET',
      headers: { ...rest, cookie: readCookieHeader() },
      maxRedirects: 0,
    });
  }
  const last = response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === 'set-cookie')
    .map((header) => header.value);
  applyCookies(jar, last);
  if (setCookies.length === 0) return { response };
  return {
    response,
    headers: { ...response.headers(), 'set-cookie': [...setCookies, ...last].join('\n') },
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
  const jar = new Map<string, string>();
  await page.route(`http://${host}/**`, async (route) => {
    try {
      await route.fulfill(await fetchStoreResponse(route, host, jar));
    } catch (error) {
      // The page moved on (a filter submitted, a link followed), or the test ended, while this
      // request was in flight: its response is gone, and nothing waits for it.
      if (!(error instanceof Error && /disposed|closed|cancel|ended/iu.test(error.message)))
        throw error;
    }
  });
  return collectPolicyViolations(page);
}

/**
 * Makes a Jordanian mobile number of its own, so the local inbox holds only this test's code.
 *
 * @returns The number's digits after `+962`.
 */
export function createTestPhone(): string {
  return `79${String(randomInt(0, 10_000_000)).padStart(7, '0')}`;
}

/**
 * Fills the checkout's delivery fields (the governorate first: choosing it prices again).
 *
 * @param page - The checkout page.
 * @param phone - The number after `+962`.
 * @param island - Whether the page runs its island (JavaScript on).
 * @returns Resolves once filled.
 */
export async function fillCheckoutForm(page: Page, phone: string, island: boolean): Promise<void> {
  // With JavaScript the island prices the governorate at once: the page loads again. It must
  // be listening first: a phone may still be loading its script.
  if (island) await page.waitForFunction(() => customElements.get('checkout-form') !== undefined);
  await Promise.all([
    island ? page.waitForEvent('framenavigated') : Promise.resolve(),
    page.locator('#checkout-region').selectOption('JO-AM'),
  ]);
  await page.waitForLoadState('load');
  await expect(page.locator('#checkout-region')).toHaveValue('JO-AM');
  await page.locator('#checkout-email').fill('ahmad@example.com');
  await page.locator('#checkout-first-name').fill('Ahmad');
  await page.locator('#checkout-last-name').fill('Saleh');
  await page.locator('#checkout-address1').fill('Rainbow St 12');
  await page.locator('#checkout-city').fill('Amman');
  await page.locator('#checkout-phone').fill(`+962 ${phone}`);
}

/** The payment simulator's test host (playwright.config.ts gives it to the API, P5-05). */
const PAYMENT_HOST = 'payments.zkzok.test';

/**
 * Lets the page reach the payment simulator's pages (P5-05) at its test host, sent to the API
 * as a DNS record would send it; its redirects back to the store come as a page that moves on.
 *
 * @param page - The test page.
 * @returns Resolves once routed.
 */
export async function openPaymentSimulator(page: Page): Promise<void> {
  await page.route(`http://${PAYMENT_HOST}/**`, async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    const response = await route.fetch({
      url: `http://127.0.0.1:3000${target.pathname}${target.search}`,
      maxRedirects: 0,
    });
    const location = response.headers()['location'];
    // The headless Chromium shell shows no page reached through a fulfilled redirect: the way
    // back to the store comes as a page that moves on at once (no script needed).
    if (response.status() >= 300 && response.status() < 400 && location) {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${encodeURI(location)}">`,
      });
      return;
    }
    await route.fulfill({ response });
  });
}
