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
// Tests compare against settings of the local services (e.g. the admin's media origins).
if (existsSync('.env')) process.loadEnvFile('.env');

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
  // `ci/` is the committed reference, made on CI's machine; `local/` is each developer's own
  // (font rendering differs between machines) and is not committed. See P0-13.
  snapshotPathTemplate: `{testFileDir}/__screenshots__/${isCi ? 'ci' : 'local'}/{testFileName}/{projectName}/{arg}{ext}`,
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  // The gallery (P0-10e), the API, the worker (P2-09), the storefront (P3-02) and the admin
  // (P0-12), served like production.
  webServer: [
    {
      command: 'pnpm --filter @zkzok/ui gallery:build && pnpm --filter @zkzok/ui gallery:preview',
      url: GALLERY_URL,
      reuseExistingServer: !isCi,
      timeout: 120_000,
    },
    {
      // The API, against the services of `pnpm dev:up` (CI provides them, P0-13), with the
      // schema migrated first. The admin's proxy (127.0.0.1) is trusted, so each test can act
      // from its own client address and rate limits stay on; the breach check (an outside
      // service) is off to keep the run hermetic.
      command:
        'node --env-file-if-exists=.env packages/db/src/migrate-cli.ts && node --env-file-if-exists=.env apps/api/src/main.ts',
      url: 'http://127.0.0.1:3000/health/live',
      reuseExistingServer: !isCi,
      timeout: 60_000,
      // The payment simulator's pages as the browser reaches them (P5-05): a test host the tests
      // route to the API, as the store's own host is (Chromium refuses frames from a public
      // page to a loopback address).
      env: {
        LOG_LEVEL: 'warn',
        TRUST_PROXY: '127.0.0.1',
        AUTH_CHECK_LEAKED_PASSWORDS: 'false',
        PAYMENT_SIMULATOR_URL: 'http://payments.zkzok.test/payment-simulator',
      },
    },
    {
      // The background worker (P2-09): runs the jobs the API starts, such as a product import
      // (P2-10). Ready once Temporal reports it running.
      command: 'node --env-file-if-exists=.env apps/worker/src/main.ts',
      wait: { stderr: /state: 'RUNNING'/u },
      reuseExistingServer: !isCi,
      timeout: 120_000,
    },
    {
      // The storefront Worker on workerd (P3-02, ADR-0020), with its local KV.
      command: 'pnpm --filter @zkzok/storefront dev',
      url: 'http://127.0.0.1:4330/health/live',
      reuseExistingServer: !isCi,
      timeout: 120_000,
    },
    {
      // The admin build, served like production with `/api` proxied to the API.
      command: 'pnpm --filter @zkzok/admin build && pnpm --filter @zkzok/admin preview',
      url: 'http://127.0.0.1:4320',
      reuseExistingServer: !isCi,
      timeout: 120_000,
    },
    {
      // The platform admin's build (P5-04), served like production with `/api` proxied.
      command:
        'pnpm --filter @zkzok/platform-admin build && pnpm --filter @zkzok/platform-admin preview',
      url: 'http://127.0.0.1:4340',
      reuseExistingServer: !isCi,
      timeout: 120_000,
    },
    {
      // The platform site (P5-13, ADR-0036), built against the API's plans and served from
      // `dist/` with its headers and 404 pages as Cloudflare serves it.
      command:
        'node --env-file-if-exists=.env apps/site/scripts/wait-for-api.ts && pnpm --filter @zkzok/site build && pnpm --filter @zkzok/site preview',
      url: 'http://127.0.0.1:4350',
      reuseExistingServer: !isCi,
      timeout: 180_000,
    },
    {
      // The merchant's phone app built for the web (P6-01, ADR-0037): the same screens through
      // react-native-web, exported by Metro and served as a static site.
      command: 'pnpm --filter @zkzok/mobile build:web && pnpm --filter @zkzok/mobile preview:web',
      url: 'http://127.0.0.1:4360',
      reuseExistingServer: !isCi,
      timeout: 180_000,
      env: { EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
    },
  ],
  projects: buildTestMatrixProjects(isCi ? TEST_BROWSERS : ['chromium']),
});
