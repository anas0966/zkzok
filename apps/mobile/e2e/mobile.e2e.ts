// The phone app built for the web (P6-01, ADR-0037): the same screens through react-native-web,
// in the browser's language and colour scheme. Camera and notifications are checked on devices;
// here, the language and direction, the theme's colours, accessibility and a clean console.
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, readTestMatrix } from '@zkzok/testing';
import ar from '../messages/ar.json' with { type: 'json' };
import en from '../messages/en.json' with { type: 'json' };
import { NATIVE_TOKENS } from '../src/theme/tokens.ts';

const MOBILE_URL = 'http://127.0.0.1:4360';
const TEXT = { ar, en } as const;

/**
 * Turns `#rrggbb` into the `rgb(r, g, b)` a browser reports.
 *
 * @param hex - The colour.
 * @returns Its computed-style form.
 */
function toRgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
}

test('opens in the phone language and scheme, mirrored for Arabic', async ({ page }, testInfo) => {
  const { locale, dir, colorScheme } = readTestMatrix(testInfo.project.name);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(MOBILE_URL);
  const title = page.getByRole('heading', { name: TEXT[locale]['mobile.welcome.title'] });
  await expect(title).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await expect(title).toHaveCSS('color', toRgb(NATIVE_TOKENS.colors[colorScheme].foreground));
  await expect(page.getByText(TEXT[locale]['mobile.welcome.soon'])).toBeVisible();
  await expectNoAccessibilityViolations(page, testInfo);
  expect(errors).toEqual([]);
});
