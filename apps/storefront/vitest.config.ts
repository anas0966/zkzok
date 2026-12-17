import { defineConfig, type Plugin } from 'vitest/config';

/** Theme files the Worker imports as text (wrangler's `Text` rule, `wrangler.jsonc`). */
const TEXT_MODULE = /\.(liquid|css)$/u;

/**
 * Imports theme files as text in tests, as wrangler does in the Worker: each resolves with
 * Vite's `?raw`, so `import source from './x.liquid'` gives the file's content (P3-04a).
 *
 * @returns The Vite plugin.
 */
function createTextImportPlugin(): Plugin {
  return {
    name: 'zkzok:text-modules',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!TEXT_MODULE.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved ? `${resolved.id}?raw` : null;
    },
  };
}

export default defineConfig({
  plugins: [createTextImportPlugin()],
  test: {
    include: ['test/**/*.test.ts'],
    // Vitest empties CSS by default; theme stylesheets must arrive as their text.
    css: { include: [/.+/u] },
    // The workerd test builds the Worker with wrangler and starts it; both take a while.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
