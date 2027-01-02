// The platform site as visitors reach it (P5-13): built against the API's plans and served
// like production. The home page in the project's language, with the published prices, no
// accessibility or policy errors and little JavaScript; the language switch; the email that
// starts sign-up in the admin; and the 404 page with its status.
import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

const SITE_URL = 'http://127.0.0.1:4350';
const API_URL = 'http://127.0.0.1:3000';
const TEXT = { ar, en } as const;
/** The most JavaScript a page may load, compressed (docs/tasks/P5-13-platform-site.md). */
const SCRIPT_BUDGET_BYTES = 10_240;

/**
 * Collects the page's console errors (a policy violation is one).
 *
 * @param page - The page.
 * @returns The errors so far, filled as they come.
 */
function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('the home page shows the published plans and switches language', async ({
  page,
}, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const other = locale === 'ar' ? 'en' : 'ar';
  const errors = collectConsoleErrors(page);
  let scriptBytes = 0;
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      scriptBytes += Number(response.headers()['content-length'] ?? 0);
    }
  });

  const home = await page.goto(`${SITE_URL}${locale === 'ar' ? '/' : '/en/'}`);
  expect(home?.headers()['content-security-policy']).toContain("script-src 'self'");
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text['site.home.title']);

  const plans = (await (await page.request.get(`${API_URL}/site/v1/plans`)).json()) as {
    plans: { id: string; monthlyCents: number }[];
  };
  for (const plan of plans.plans) {
    await expect(page.locator(`[data-plan-price="${plan.id}"]`)).toHaveText(
      `$${String(plan.monthlyCents / 100)}`,
    );
  }
  await expectNoAccessibilityViolations(page, testInfo);
  expect(errors).toEqual([]);
  expect(scriptBytes).toBeLessThan(SCRIPT_BUDGET_BYTES);

  // The language switch opens the same page in the other language.
  await page.getByRole('link', { name: text['site.nav.switchLanguage'] }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TEXT[other]['site.home.title']);
});

test('the email in the hero starts sign-up in the admin', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  await page.goto(`${SITE_URL}${locale === 'ar' ? '/' : '/en/'}`);
  const email = `site-${String(Date.now())}@example.com`;
  await page.getByRole('textbox', { name: text['site.home.email'] }).fill(email);
  await page.getByRole('button', { name: text['site.nav.startTrial'] }).click();
  await expect(page).toHaveURL(/\/sign-up\?email=/u);
  await expect(page.locator('input[type="email"]')).toHaveValue(email);
});

test('a missing page answers 404 in its language', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const missing = await page.goto(`${SITE_URL}${locale === 'ar' ? '' : '/en'}/no-such-page`);
  expect(missing?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(text['site.notFound.title']);
  await expectNoAccessibilityViolations(page, testInfo);
});

test('the pricing page switches period without a script error', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const text = TEXT[locale];
  const errors = collectConsoleErrors(page);
  await page.goto(`${SITE_URL}${locale === 'ar' ? '' : '/en'}/pricing/`);
  const plans = (await (await page.request.get(`${API_URL}/site/v1/plans`)).json()) as {
    plans: { id: string; monthlyCents: number; yearlyCents: number }[];
  };
  const pro = plans.plans.find((plan) => plan.id === 'pro');
  const monthly = page.locator('[data-plan-price="pro"][data-plan-period="monthly"]');
  const yearly = page.locator('[data-plan-price="pro"][data-plan-period="yearly"]');
  await expect(yearly).toBeVisible();
  await expect(monthly).toBeHidden();
  await expect(yearly).toHaveText(
    `$${(Math.floor((pro?.yearlyCents ?? 0) / 12) / 100).toFixed(2)}`,
  );
  await page.getByText(text['site.pricing.period.monthly'], { exact: true }).click();
  await expect(monthly).toBeVisible();
  await expect(monthly).toHaveText(`$${String((pro?.monthlyCents ?? 0) / 100)}`);
  await expectNoAccessibilityViolations(page, testInfo);
  await page.goto(`${SITE_URL}${locale === 'ar' ? '' : '/en'}/features/payments/`);
  await expectNoAccessibilityViolations(page, testInfo);
  expect(errors).toEqual([]);
});

test('every link inside the site leads to an accessible page', async ({ page }, testInfo) => {
  // About thirty pages, each checked with axe: longer than one page's test in slower engines.
  test.setTimeout(180_000);
  const { locale } = readTestMatrix(testInfo.project.name);
  const seen = new Set<string>();
  const queue = [`${SITE_URL}${locale === 'ar' ? '/' : '/en/'}`];
  while (queue.length > 0) {
    const url = queue.shift() ?? '';
    if (seen.has(url)) continue;
    seen.add(url);
    const response = await page.goto(url);
    expect(response?.status(), url).toBe(200);
    await expectNoAccessibilityViolations(page, testInfo);
    // Nothing wider than the screen (P5-16: the pricing table's hidden labels once widened
    // the page on a phone, pushing the period switch off screen).
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
      url,
    ).toBe(true);
    const hrefs = await page
      .locator('a[href^="/"]')
      .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
    for (const href of hrefs) {
      const next = href.split('#')[0] ?? '';
      if (!seen.has(next)) queue.push(next);
    }
  }
  // Both languages' pages: home, pricing, the overview and six features, each in two.
  expect(seen.size).toBeGreaterThanOrEqual(18);
});
