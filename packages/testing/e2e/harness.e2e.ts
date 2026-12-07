import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  expectDocumentDirection,
  expectNoAccessibilityViolations,
  readTestMatrix,
} from '../src/index.ts';

const harnessUrl = (file: string, locale: string): string =>
  `${pathToFileURL(join(import.meta.dirname, '..', 'harness', file)).href}?locale=${locale}`;

test('the harness page renders in the project direction, theme and passes axe', async ({
  page,
}, testInfo) => {
  const { locale, colorScheme } = readTestMatrix(testInfo.project.name);
  await page.goto(harnessUrl('index.html', locale));
  await expectDocumentDirection(page, testInfo);
  const prefersDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
  expect(prefersDark).toBe(colorScheme === 'dark');
  await expectNoAccessibilityViolations(page, testInfo);
});

test('expectNoAccessibilityViolations fails on a page with a critical violation', async ({
  page,
}, testInfo) => {
  test.skip(!testInfo.project.name.endsWith('en-light'), 'One project is enough for this check.');
  await page.goto(harnessUrl('inaccessible.html', 'en'));
  await expect(expectNoAccessibilityViolations(page, testInfo)).rejects.toThrow(/button-name/);
});
