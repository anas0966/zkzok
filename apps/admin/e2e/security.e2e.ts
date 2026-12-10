/**
 * The admin's security headers across the matrix (P1-10): the document carries them, and no
 * screen or dialog breaks the Content-Security-Policy.
 */
import { expect, test, type Page } from '@playwright/test';
import { readTestMatrix } from '@zkzok/testing';
import { buildAdminSecurityHeaders, readMediaOrigins } from '../src/security-headers.ts';
import { ADMIN_URL, TEXT, signInAsNewUser } from './session.ts';

/**
 * Collects every Content-Security-Policy violation the page reports, from its first script.
 *
 * @param page - The test page.
 * @returns A reader for the violations so far (`directive: blocked URI`).
 */
async function watchPolicyViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { cspViolations: string[] }).cspViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(`${event.violatedDirective}: ${event.blockedURI}`);
    });
  });
  return () =>
    page.evaluate(() => (window as unknown as { cspViolations?: string[] }).cspViolations ?? []);
}

test('serves the admin with its security headers', async ({ page }) => {
  const response = await page.goto(`${ADMIN_URL}/sign-in`);
  const headers = response?.headers() ?? {};
  for (const [name, value] of Object.entries(
    buildAdminSecurityHeaders(readMediaOrigins(process.env)),
  )) {
    expect(headers[name.toLowerCase()], name).toBe(value);
  }
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).not.toContain("'unsafe-eval'");
});

test('breaks no policy on the account screens or in a dialog', async ({ page }, testInfo) => {
  const text = TEXT[readTestMatrix(testInfo.project.name).locale];
  const readViolations = await watchPolicyViolations(page);
  await page.goto(`${ADMIN_URL}/sign-in`);
  await expect(page.getByRole('heading').first()).toBeVisible();
  await signInAsNewUser(page);
  for (const path of ['/', '/stores', '/subscriptions', '/team/roles', '/activity', '/profile']) {
    await page.goto(`${ADMIN_URL}${path}`);
    await expect(page.getByRole('main')).toBeVisible();
  }
  await page.goto(`${ADMIN_URL}/team`);
  await page.getByRole('button', { name: text['admin.team.invite'] }).click();
  await expect(page.getByRole('dialog', { name: text['admin.team.inviteTitle'] })).toBeVisible();
  expect(await readViolations()).toEqual([]);
});
