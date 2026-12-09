import { createNodeAlignedResolve } from '@zkzok/testing/vitest-resolve';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // graphql must resolve to the same file as for Node (see vitest-resolve.ts).
  ...createNodeAlignedResolve(import.meta.dirname),
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['@zkzok/testing/load-env'],
    globalSetup: ['test/migrate.ts'],
    // Tests share one database; files run one after another.
    fileParallelism: false,
  },
});
