/**
 * Playwright configuration for every end-to-end test in the repository.
 * The browser × locale × theme matrix comes from @zkzok/testing (docs/tasks/P0-07-test-infrastructure.md).
 * Locally only Chromium is installed; CI runs the full matrix.
 */
import { defineConfig } from '@playwright/test';
import { buildTestMatrixProjects, TEST_BROWSERS } from './packages/testing/src/matrix.ts';

const isCi = process.env['CI'] === 'true';

export default defineConfig({
  testDir: '.',
  testMatch: '**/e2e/**/*.e2e.ts',
  testIgnore: ['**/node_modules/**'],
  fullyParallel: true,
  forbidOnly: isCi,
  retries: isCi ? 2 : 0,
  reporter: isCi ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: isCi ? 'on-first-retry' : 'off' },
  projects: buildTestMatrixProjects(isCi ? TEST_BROWSERS : ['chromium']),
});
