/**
 * Module boundary rules (CLAUDE.md: "no module reads another module's internals").
 * See docs/tasks/P0-05-duplication-and-boundaries.md.
 */
/** Module files the core package publishes (`exports`), as path patterns: public entry points. */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- dependency-cruiser loads this config as CommonJS.
const PUBLISHED_MODULE_FILES = Object.values(require('./packages/core/package.json').exports)
  .filter((target) => target.startsWith('./src/modules/'))
  .map((target) => `^packages/core/${target.slice(2).replaceAll('.', '\\.')}$`);

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular imports make modules impossible to reason about in isolation.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-app-to-app',
      severity: 'error',
      comment: 'An app never imports another app. Share code through packages/.',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/([^/]+)/', pathNot: '^apps/$1/' },
    },
    {
      name: 'no-package-to-app',
      severity: 'error',
      comment: 'Packages are shared building blocks and never depend on an app.',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'no-module-internals',
      severity: 'error',
      comment:
        'A domain module may use another module only through its public entry points: its index.ts, or a file the core package publishes (`exports`: pure files such as stores/money.ts), CLAUDE.md, ADR-0005.',
      from: { path: '^packages/core/src/modules/([^/]+)/' },
      to: {
        path: '^packages/core/src/modules/([^/]+)/',
        pathNot: [
          '^packages/core/src/modules/$1/',
          '^packages/core/src/modules/[^/]+/index\\.ts$',
          ...PUBLISHED_MODULE_FILES,
        ],
      },
    },
    {
      name: 'no-test-imports-in-src',
      severity: 'error',
      comment: 'Production code never imports tests or fixtures.',
      from: { pathNot: '(\\.test\\.tsx?$|/test/)' },
      to: { path: '(\\.test\\.tsx?$|/test/)' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(node_modules|dist|coverage|test/fixtures)' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.json'] },
    reporterOptions: { mermaid: { minify: false } },
  },
};
