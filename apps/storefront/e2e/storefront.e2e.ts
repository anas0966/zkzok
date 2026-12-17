/**
 * The storefront Worker on workerd (`wrangler dev`, P3-02) across the matrix: an address with
 * no store shows the platform's 404 in the visitor's language, accessible, with the security
 * headers and no policy violation.
 */
import { expect, test } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };

/** Where `wrangler dev` serves the storefront; an IP address is never a store's host. */
const STOREFRONT_URL = 'http://127.0.0.1:4330';

test('shows the store-not-found page in the visitor’s language', async ({ page }, testInfo) => {
  const { locale } = readTestMatrix(testInfo.project.name);
  const messages = locale === 'ar' ? ar : en;
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('Content-Security-Policy')) violations.push(message.text());
  });
  const response = await page.goto(`${STOREFRONT_URL}/products/anything`);
  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole('heading', { level: 1, name: messages['storefront.notFound.title'] }),
  ).toBeVisible();
  await expect(page).toHaveTitle(messages['storefront.notFound.title']);
  await expectDocumentDirection(page, testInfo);
  await expectNoAccessibilityViolations(page, testInfo);
  const headers = response?.headers() ?? {};
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['cache-control']).toBe('no-store');
  expect(violations).toEqual([]);
});

test('refuses methods other than GET and HEAD', async ({ request }) => {
  const response = await request.post(`${STOREFRONT_URL}/`, { form: { q: 'x' } });
  expect(response.status()).toBe(405);
  expect(response.headers()['allow']).toBe('GET, HEAD');
});
