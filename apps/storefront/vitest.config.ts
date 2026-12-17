import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The workerd test builds the Worker with wrangler and starts it; both take a while.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
