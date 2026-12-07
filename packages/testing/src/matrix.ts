/**
 * The compatibility matrix every UI is tested against: browser × locale × colour scheme.
 * See docs/tasks/P0-07-test-infrastructure.md.
 * @module testing
 */
import { devices, type Project } from '@playwright/test';

/** Browsers and device profiles in the matrix. */
export const TEST_BROWSERS = ['chromium', 'webkit', 'firefox', 'pixel', 'iphone'] as const;
/** Interface languages; Arabic is right-to-left. */
export const TEST_LOCALES = ['ar', 'en'] as const;
/** Colour schemes the design system supports. */
export const TEST_COLOR_SCHEMES = ['light', 'dark'] as const;

/** One browser or device profile of the matrix. */
export type TestBrowser = (typeof TEST_BROWSERS)[number];
/** One interface language of the matrix. */
export type TestLocale = (typeof TEST_LOCALES)[number];
/** One colour scheme of the matrix. */
export type TestColorScheme = (typeof TEST_COLOR_SCHEMES)[number];

/** A single cell of the matrix, as read from a Playwright project name. */
export interface TestMatrixCell {
  /** Browser or device profile. */
  readonly browser: TestBrowser;
  /** Interface language. */
  readonly locale: TestLocale;
  /** Text direction that follows from the language. */
  readonly dir: 'rtl' | 'ltr';
  /** Colour scheme. */
  readonly colorScheme: TestColorScheme;
}

/** Playwright device descriptor used for each browser profile. */
const DEVICE_BY_BROWSER: Record<TestBrowser, string> = {
  chromium: 'Desktop Chrome',
  webkit: 'Desktop Safari',
  firefox: 'Desktop Firefox',
  pixel: 'Pixel 7',
  iphone: 'iPhone 15',
};

/**
 * Tells whether a value is one of the allowed options.
 *
 * @param options - Allowed values.
 * @param value - Value to test.
 * @returns True when the value is in the list.
 */
export function isOneOf<T extends string>(
  options: readonly T[],
  value: string | undefined,
): value is T {
  return value !== undefined && (options as readonly string[]).includes(value);
}

/**
 * Reads the matrix cell from a project name of the form `<browser>-<locale>-<scheme>`,
 * e.g. `webkit-ar-dark`.
 *
 * @param projectName - Name of the running Playwright project.
 * @returns The browser, locale, direction and colour scheme.
 * @throws Error when the name is not a matrix project name.
 * @see buildTestMatrixProjects - creates the names this function reads.
 */
export function readTestMatrix(projectName: string): TestMatrixCell {
  const [browser, locale, colorScheme, ...rest] = projectName.split('-');
  if (
    rest.length > 0 ||
    !isOneOf(TEST_BROWSERS, browser) ||
    !isOneOf(TEST_LOCALES, locale) ||
    !isOneOf(TEST_COLOR_SCHEMES, colorScheme)
  ) {
    throw new Error(
      `"${projectName}" is not a matrix project name. Expected <browser>-<locale>-<scheme>, e.g. chromium-ar-light.`,
    );
  }
  return { browser, locale, dir: locale === 'ar' ? 'rtl' : 'ltr', colorScheme };
}

/**
 * Builds one Playwright project per matrix cell for the given browsers.
 *
 * @param browsers - Browsers to include; CI passes all, local runs pass the installed ones.
 * @returns Playwright projects named `<browser>-<locale>-<scheme>`.
 * @see readTestMatrix - reads a cell back from a project name.
 */
export function buildTestMatrixProjects(
  browsers: readonly TestBrowser[] = TEST_BROWSERS,
): Project[] {
  const projects: Project[] = [];
  for (const browser of browsers) {
    const device = devices[DEVICE_BY_BROWSER[browser]];
    for (const locale of TEST_LOCALES) {
      for (const colorScheme of TEST_COLOR_SCHEMES) {
        projects.push({
          name: `${browser}-${locale}-${colorScheme}`,
          use: {
            ...device,
            locale,
            colorScheme,
            extraHTTPHeaders: { 'Accept-Language': locale },
          },
        });
      }
    }
  }
  return projects;
}
