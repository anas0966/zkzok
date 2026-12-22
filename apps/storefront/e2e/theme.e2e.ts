/**
 * The default theme on a real store (P3-04a): the Worker on workerd, the platform API and the
 * database, across the matrix. A shopper browses home → collection → product → search → a
 * missing page, in the project's language, with the page policy kept and axe passing.
 */
import { expect, test, type APIResponse, type Page, type Route } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
  collectPolicyViolations,
} from '@zkzok/testing';
import themeAr from '../themes/default/locales/ar.json' with { type: 'json' };
import themeEn from '../themes/default/locales/en.json' with { type: 'json' };
import { seedStore, type SeededStore } from './seed-store.ts';

/** Where `wrangler dev` serves the storefront. */
const WORKER = 'http://127.0.0.1:4330';

let store: SeededStore;

test.beforeAll(async () => {
  store = await seedStore();
});

/**
 * Fetches a store request from the local Worker on the store's host. A cart form's 303 is
 * followed here, with the cookies it sets, and the browser gets the page it leads to with
 * those cookies: the headless Chromium shell does not show a page reached through a
 * redirect that a route fulfilled.
 *
 * @param route - The intercepted request.
 * @returns What to fulfill it with.
 */
async function fetchStoreResponse(
  route: Route,
): Promise<{ response: APIResponse; headers?: Record<string, string> }> {
  const url = new URL(route.request().url());
  const headers: Record<string, string> = { ...route.request().headers(), host: store.host };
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
 * @returns The violations so far.
 */
async function openStore(page: Page): Promise<() => Promise<string[]>> {
  await page.route(`http://${store.host}/**`, async (route) => {
    try {
      await route.fulfill(await fetchStoreResponse(route));
    } catch (error) {
      // The page moved on (a filter submitted, a link followed), or the test ended, while this
      // request was in flight: its response is gone, and nothing waits for it.
      if (!(error instanceof Error && /disposed|closed|cancel|ended/iu.test(error.message)))
        throw error;
    }
  });
  return collectPolicyViolations(page);
}

test('a shopper browses the store from home to a product, then searches', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const prefix = english ? '/en' : '';
  const readViolations = await openStore(page);

  const home = await page.goto(`http://${store.host}${prefix}/`);
  expect(home?.status()).toBe(200);
  await expect(page).toHaveTitle(store.name);
  await expectDocumentDirection(page, testInfo);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(store.name);
  await expectNoAccessibilityViolations(page, testInfo);

  // The "shop by category" card leads to the collection.
  await page
    .locator(
      `a.category-card[href="${prefix}/collections/${encodeURIComponent(store.collections.shirts)}"]`,
    )
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('قمصان');
  await expect(page.getByText(english ? '3 products' : '3 منتجات')).toBeVisible();
  await page.getByLabel(english ? 'Sort' : 'الترتيب').selectOption('price_desc');
  await page.getByRole('button', { name: english ? 'Apply' : 'تطبيق' }).click();
  await expect(page).toHaveURL(/sort=price_desc/u);
  await expectNoAccessibilityViolations(page, testInfo);

  // The most expensive shirt comes first; its page shows the sale and the add-to-cart button.
  await page.locator('.card__title a').first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    english ? 'Wrap Linen Shirt' : 'قميص كتان ملفوف',
  );
  await expect(
    page.getByRole('button', { name: english ? 'Add to cart' : 'أضف إلى السلة' }),
  ).toBeEnabled();
  await expectNoAccessibilityViolations(page, testInfo);

  // Search, Arabic folded on the server: "قميص" finds the four shirts (the dress too).
  await page.goto(
    `http://${store.host}${prefix}/search?q=${encodeURIComponent(english ? 'Shirt' : 'قميص')}`,
  );
  await expect(page.locator('.card')).toHaveCount(4);

  const missing = await page.goto(`http://${store.host}${prefix}/products/nothing-here`);
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    english ? 'This page is on holiday' : 'هذه الصفحة في إجازة',
  );
  await expectNoAccessibilityViolations(page, testInfo);
  expect(await readViolations()).toEqual([]);
});

test('switches language on the same page, and shows a sold-out product as unavailable', async ({
  page,
}) => {
  await openStore(page);
  await page.goto(`http://${store.host}/products/${encodeURIComponent(store.products.soldOut)}`);
  await expect(page.getByText('غير متوفر حاليًا')).toBeVisible();
  // The language is in the header's language and market picker (P3-05a).
  await page.locator('.locale-picker summary').click();
  await page.getByRole('link', { name: /English/u }).click();
  await expect(page).toHaveURL(new RegExp(`/en/products/`, 'u'));
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wool Blend Scarf');
  await expect(page.getByText('Currently unavailable')).toBeVisible();
});

test('shows the theme settings the merchant published, in each language', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const readViolations = await openStore(page);
  await page.goto(`http://${store.host}${english ? '/en' : ''}/`);
  await expect(page.locator('.announcement')).toHaveText(
    english ? 'Free delivery over 50 JOD' : 'توصيل مجاني للطلبات فوق 50 دينارًا',
  );
  await expect(page.locator('.values__item')).toHaveCount(2);
  await expect(
    page.getByRole('heading', { name: english ? 'Linen from Amman' : 'كتان من عمّان' }),
  ).toBeVisible();
  await expect(page.locator('.story img')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: english ? 'Linen picks' : 'مختارات الكتان' }),
  ).toBeVisible();
  // The featured products are the linen collection's four.
  await expect(page.locator('.section .card')).toHaveCount(4);
  await expect(page.locator('.footer__about')).toHaveText(
    english ? 'Linen clothing from Amman.' : 'ملابس كتان من عمّان.',
  );
  // The merchant's colour reaches the buttons through the second, fingerprinted style.
  const accent = await page
    .locator('.hero .button--primary')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(accent).toBe('rgb(15, 118, 110)');
  await expectNoAccessibilityViolations(page, testInfo);
  expect(await readViolations()).toEqual([]);
});

test('chooses a variant and an image on the product page, with JavaScript and without', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const prefix = locale === 'en' ? '/en' : '';
  const readViolations = await openStore(page);
  const productUrl = `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`;
  await page.goto(productUrl);
  const price = page.locator('[data-variant-price]');
  await expect(price).toContainText('49.000');
  // The island is defined: the form's own button is hidden, and choosing updates in place.
  await expect(page.locator('.variant-form__apply')).toBeHidden();
  await page.locator('label.swatch', { hasText: /^\s*L\s*$/u }).click();
  await expect(price).toContainText('51.000');
  await expect(page).toHaveURL(/[?&]variant=/u);
  await expect(page.locator('[data-option-label]')).toHaveText('L');
  // The gallery: the second thumbnail brings its image into view and becomes current.
  const thumbs = page.locator('.product__thumbs a');
  await expect(thumbs).toHaveCount(2);
  await thumbs.nth(1).click();
  await expect(thumbs.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(thumbs.nth(0)).not.toHaveAttribute('aria-current', 'true');
  await expectNoAccessibilityViolations(page, testInfo);
  expect(await readViolations()).toEqual([]);

  // Without JavaScript the same choice reloads the page on the variant.
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const plainPage = await plain.newPage();
  await openStore(plainPage);
  await plainPage.goto(productUrl);
  await plainPage.locator('label.swatch', { hasText: /^\s*L\s*$/u }).click();
  await plainPage.locator('.variant-form__apply').click();
  await expect(plainPage).toHaveURL(/[?&]option0=L/u);
  await expect(plainPage.locator('[data-variant-price]')).toContainText('51.000');
  await plain.close();
});

test('suggests products while typing, and keeps the market the shopper picks', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const prefix = english ? '/en' : '';
  const readViolations = await openStore(page);
  await page.goto(`http://${store.host}${prefix}/`);
  // On a phone the search is in the menu's drawer (227), with the same suggestions.
  const phone = !(await page.locator('#header-search').isVisible());
  if (phone) await page.locator('.drawer > summary').click();
  const searchId = phone ? 'drawer-search' : 'header-search';
  const search = page.locator(`#${searchId}`);
  await search.fill(english ? 'Shirt' : 'قميص');
  const options = page.locator(`#${searchId}-list [role=option]`);
  // Four shirts and the link to all results.
  await expect(options).toHaveCount(5);
  await expect(search).toHaveAttribute('aria-expanded', 'true');
  await expectNoAccessibilityViolations(page, testInfo);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${prefix}/products/`, 'u'));

  // The market picker's link sets the market and returns to the same page. Its 303 is asked
  // of the Worker directly: browsers differ in following a redirect through request routing.
  const here = new URL(page.url());
  await page.locator('.locale-picker summary').click();
  const marketLink = page.getByRole('link', { name: english ? /Saudi Arabia/u : /السعودية/u });
  const href = (await marketLink.getAttribute('href')) ?? '';
  const answer = await page.request.get(`${WORKER}${href}`, {
    headers: { host: store.host },
    maxRedirects: 0,
  });
  expect(answer.status()).toBe(303);
  expect(answer.headers()['location']).toBe(`${here.pathname}${here.search}`);
  expect(answer.headers()['set-cookie']).toMatch(
    /^market=SA; Path=\/; Max-Age=31536000; SameSite=Lax; HttpOnly/u,
  );
  await page.context().addCookies([{ name: 'market', value: 'SA', url: here.origin }]);
  await page.goto(here.href);
  await page.locator('.locale-picker summary').click();
  await expect(marketLink).toHaveAttribute('aria-current', 'true');
  // Escape closes the picker and returns to its button.
  await page.keyboard.press('Escape');
  await expect(page.locator('.locale-picker__panel')).toBeHidden();
  expect(await readViolations()).toEqual([]);
});

test('filters a collection beside the grid, as a sheet on a phone, and without JavaScript', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const english = locale === 'en';
  const prefix = english ? '/en' : '';
  const readViolations = await openStore(page);
  const collectionUrl = `http://${store.host}${prefix}/collections/${encodeURIComponent(store.collections.linen)}`;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(collectionUrl);
  const cards = page.locator('.collection-layout__main .card');
  await expect(cards).toHaveCount(4);
  // Beside the grid a ticked type applies at once (the island), with its chip above.
  const shirts = page.getByRole('checkbox', { name: /قمصان/u });
  await shirts.check();
  await expect(page).toHaveURL(/filter\.type=/u);
  await expect(cards).toHaveCount(3);
  await expect(page.locator('.chip')).toHaveCount(1);
  await expectNoAccessibilityViolations(page, testInfo);
  // A highest price, confirmed with Enter: 49 and 45 JOD stay.
  const highest = page.getByRole('textbox', { name: english ? 'Highest price' : 'أعلى سعر' });
  await highest.fill('50');
  await highest.press('Enter');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('.chip')).toHaveCount(2);
  // The type's chip removes the type only.
  await page.locator('.chip', { hasText: /قمصان/u }).click();
  await expect(page).not.toHaveURL(/filter\.type=/u);
  await expect(page).toHaveURL(/filter\.price\.max=50/u);
  await page
    .getByRole('link', { name: english ? 'Clear all' : 'مسح الكل' })
    .first()
    .click();
  await expect(cards).toHaveCount(4);
  expect(await readViolations()).toEqual([]);

  // On a phone the filters open as a sheet and apply with their button.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(collectionUrl);
  await page.locator('.filters__toggle').click();
  await page.locator('label.pill', { hasText: /^\s*S\s*\(/u }).click();
  await page.getByRole('button', { name: english ? 'Show results' : 'عرض النتائج' }).click();
  await expect(page).toHaveURL(/filter\.option\./u);
  await expect(page.locator('.filters__toggle')).toContainText('· 1');
  await expectNoAccessibilityViolations(page, testInfo);

  // Without JavaScript the same form applies with its button.
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const plainPage = await plain.newPage();
  await openStore(plainPage);
  await plainPage.goto(collectionUrl);
  // On a phone they are in a native disclosure, which opens without scripts too.
  const toggle = plainPage.locator('.filters__toggle');
  if (await toggle.isVisible()) await toggle.click();
  await plainPage.getByRole('checkbox', { name: /فساتين/u }).check();
  await plainPage.getByRole('button', { name: english ? 'Show results' : 'عرض النتائج' }).click();
  await expect(plainPage.locator('.collection-layout__main .card')).toHaveCount(1);
  await plain.close();
});

test('tells search engines each page’s address, what it sells, and where every page is', async ({
  page,
}) => {
  await openStore(page);
  const productUrl = `http://${store.host}/products/${encodeURIComponent(store.products.shirt)}`;
  await page.goto(`${productUrl}?variant=x`);
  // One address per page, in each language (P3-09).
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', productUrl);
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
    'href',
    `http://${store.host}/en/products/${encodeURIComponent(store.products.shirt)}`,
  );
  const structured = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((elements) =>
      elements.map((element) => JSON.parse(element.textContent) as { '@type': string }),
    );
  expect(structured.map((item) => item['@type'])).toEqual(['Product', 'BreadcrumbList']);
  expect(structured[0]).toMatchObject({
    offers: expect.arrayContaining([expect.objectContaining({ priceCurrency: 'JOD' })]),
  });
  // The files crawlers read, on the store's own host.
  const readText = (path: string) =>
    page.evaluate(async (target) => (await fetch(target)).text(), path);
  expect(await readText('/robots.txt')).toContain(`Sitemap: http://${store.host}/sitemap.xml`);
  expect(await readText('/sitemap.xml')).toContain('/sitemaps/products-1.xml');
  expect(await readText('/sitemaps/products-1.xml')).toContain(`<loc>${productUrl}</loc>`);
});

test('adds to the cart in a drawer, changes it on the cart page, and works without JavaScript', async ({
  page,
  browser,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = locale === 'en' ? themeEn : themeAr;
  const prefix = locale === 'en' ? '/en' : '';
  const readViolations = await openStore(page);
  const productUrl = `http://${store.host}${prefix}/products/${encodeURIComponent(store.products.shirt)}`;
  await page.goto(productUrl);
  await page.getByRole('button', { name: text['product.add_to_cart'] }).click();
  // The drawer (72) opens with what was added, and the header counts the units.
  const drawer = page.locator('dialog[data-drawer]');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('status')).toContainText(
    text['cart.added'].replace(' {title}', ''),
  );
  await expect(page.locator('[data-cart-count]')).toHaveText('1');
  await expectNoAccessibilityViolations(page, testInfo);
  await drawer.getByRole('button', { name: text['cart.increase'] }).click();
  await expect(page.locator('[data-cart-count]')).toHaveText('2');
  await drawer.getByRole('link', { name: text['cart.view'] }).click();

  // The cart page (29): two units at 49.000, changed and removed with its forms.
  await expect(
    page.getByRole('heading', { level: 1, name: new RegExp(text['cart.title'], 'u') }),
  ).toBeVisible();
  await expect(page.locator('.cart-summary__total')).toContainText('98.000');
  await expectNoAccessibilityViolations(page, testInfo);
  await page.getByRole('button', { name: text['cart.decrease'] }).click();
  await expect(page.locator('.cart-summary__total')).toContainText('49.000');
  // The store has no shipping zone yet: the estimate says so.
  await page.locator('#cart-destination').selectOption('JO');
  await page.getByRole('button', { name: text['cart.estimate_submit'] }).click();
  await expect(page.getByText(text['cart.estimate_none'])).toBeVisible();
  await page.locator('.cart-line__remove').click();
  await expect(page.getByText(text['cart.empty'])).toBeVisible();
  await expect(page.locator('[data-cart-count]')).toBeHidden();
  expect(await readViolations()).toEqual([]);

  // Without JavaScript the same button posts the form and goes to the cart page.
  const plain = await browser.newContext({ javaScriptEnabled: false });
  const plainPage = await plain.newPage();
  await openStore(plainPage);
  await plainPage.goto(productUrl);
  await plainPage.getByRole('button', { name: text['product.add_to_cart'] }).click();
  await expect(
    plainPage.getByRole('heading', { level: 1, name: new RegExp(text['cart.title'], 'u') }),
  ).toBeVisible();
  await expect(plainPage.locator('.cart-line__title')).toHaveCount(1);
  await plain.close();
});
