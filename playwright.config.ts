/**
 * Playwright configuration for every end-to-end test in the repository.
 * The browser × locale × theme matrix comes from @zkzok/testing (docs/tasks/P0-07-test-infrastructure.md).
 * Locally only Chromium is installed; CI runs the full matrix.
 * The component gallery is started on 127.0.0.1:4310 (docs/tasks/P0-10-design-system-components.md, P0-10e).
 */
import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';
import { buildTestMatrixProjects, TEST_BROWSERS } from './packages/testing/src/matrix.ts';

const isCi = process.env['CI'] === 'true';

/**
 * Chromium preinstalled in the cloud work environment. Its revision can lag the Playwright
 * version (ADR-0010 keeps Playwright current), so local runs use it when present; CI and team
 * machines install the matching browsers with `playwright install`.
 */
const LOCAL_CHROMIUM_PATH = '/opt/pw-browsers/chromium';
const localChromium = !isCi && existsSync(LOCAL_CHROMIUM_PATH);

/** Where the component gallery is served during end-to-end tests. */
const GALLERY_URL = 'http://127.0.0.1:4310';

export default defineConfig({
  testDir: '.',
  testMatch: '**/e2e/**/*.e2e.ts',
  testIgnore: ['**/node_modules/**'],
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 2 : 0,
  reporter: isCi ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: isCi ? 'on-first-retry' : 'off',
    ...(localChromium ? { launchOptions: { executablePath: LOCAL_CHROMIUM_PATH } } : {}),
  },
  // Reference screenshots live next to each test file, one folder per matrix project.
  snapshotPathTemplate: '{testFileDir}/__screenshots__/{testFileName}/{projectName}/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  // The design-system gallery (packages/ui/gallery), built and served like production files.
  webServer: {
    command: 'pnpm --filter @zkzok/ui gallery:build && pnpm --filter @zkzok/ui gallery:preview',
    url: GALLERY_URL,
    reuseExistingServer: !isCi,
    timeout: 120_000,
  },
  projects: buildTestMatrixProjects(isCi ? TEST_BROWSERS : ['chromium']),
});
