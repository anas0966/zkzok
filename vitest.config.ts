/**
 * Root Vitest configuration: runs every package's unit tests as one suite with coverage.
 * Per-package configs still work on their own (`pnpm --filter <pkg> test`).
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'tools/*/vitest.config.ts',
      'packages/*/vitest.config.ts',
      'apps/*/vitest.config.ts',
      'first-party-apps/*/vitest.config.ts',
    ],
    coverage: {
      provider: 'v8',
      include: ['{tools,packages,apps,first-party-apps}/*/src/**/*.{ts,tsx}'],
      // The phone app runs under Jest (jest-expo) with its own threshold (ADR-0037).
      exclude: ['**/*.d.ts', '**/index.ts', 'packages/testing/src/assertions.ts', 'apps/mobile/**'],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
      reporter: ['text-summary', 'html'],
    },
  },
});
