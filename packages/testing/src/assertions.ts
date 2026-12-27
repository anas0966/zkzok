/**
 * Assertions shared by every UI test: document direction and accessibility.
 * @module testing
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { readTestMatrix } from './matrix.ts';

/** axe tags checked on every page: WCAG 2.1 levels A and AA. */
export const ACCESSIBILITY_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

/** Violations of these impacts fail the test; lower ones are reported only. */
const BLOCKING_IMPACTS = new Set(['critical', 'serious']);

/**
 * Checks that `<html>` carries the `lang` and `dir` of the running matrix project,
 * e.g. `lang="ar" dir="rtl"` for `chromium-ar-light`.
 *
 * @param page - The page under test.
 * @param testInfo - Playwright test info, used for the project name.
 * @returns Resolves when both attributes match.
 * @see readTestMatrix - derives the expected values.
 */
export async function expectDocumentDirection(page: Page, testInfo: TestInfo): Promise<void> {
  const { locale, dir } = readTestMatrix(testInfo.project.name);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('lang', new RegExp(`^${locale}(-|$)`));
  await expect(html).toHaveAttribute('dir', dir);
}

/**
 * Runs axe on the page, once its finite animations have ended, and fails on critical or
 * serious WCAG 2.1 AA violations.
 * Minor and moderate ones are attached to the report so they are not lost.
 *
 * @param page - The page under test.
 * @param testInfo - Playwright test info, used to attach the full report.
 * @returns Resolves when no blocking violation is found.
 */
export async function expectNoAccessibilityViolations(
  page: Page,
  testInfo: TestInfo,
): Promise<void> {
  // Colours caught mid-transition (a button just clicked or hovered) are a blend no design
  // token has: let finite animations and transitions end first (spinners run forever).
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page }).withTags([...ACCESSIBILITY_TAGS]).analyze();
  await testInfo.attach('axe-results', {
    body: JSON.stringify(results.violations, null, 2),
    contentType: 'application/json',
  });
  const blocking = results.violations
    .filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ''))
    .map((v) => `${v.id} (${String(v.impact)}): ${v.help} — ${String(v.nodes.length)} element(s)`);
  expect(blocking, 'Blocking accessibility violations').toEqual([]);
}
