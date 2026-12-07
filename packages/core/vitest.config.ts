import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['@zkzok/testing/load-env'],
    globalSetup: ['test/migrate.ts'],
    // Tests share one database; files run one after another.
    fileParallelism: false,
  },
});
