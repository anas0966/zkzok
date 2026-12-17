/// <reference lib="dom" />
/**
 * Content-Security-Policy checks for end-to-end tests (P1-10 admin, P3-04a storefront).
 * @module testing
 */
import type { Page } from '@playwright/test';

/**
 * Collects every Content-Security-Policy violation the page reports, from its first script.
 *
 * @param page - The test page.
 * @returns A reader for the violations so far (`directive: blocked URI`).
 */
export async function collectPolicyViolations(page: Page): Promise<() => Promise<string[]>> {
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
