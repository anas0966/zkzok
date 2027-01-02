// @ts-check
/**
 * ESLint configuration for the whole monorepo.
 * Enforces rules 3 and 4 of CLAUDE.md: clear verb-first function names and a
 * TSDoc comment on every exported function. See ADR-0004.
 */
import js from '@eslint/js';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Verbs a function name may start with. A name that starts with none of them
 * is rejected, so names like `orderData()` or `doStuff()` cannot slip in.
 * Extend this list in a PR (with a reason) rather than disabling the rule.
 */
const FUNCTION_VERBS = [
  'accept',
  'add',
  'apply',
  'approve',
  'archive',
  'assert',
  'assign',
  'build',
  'calculate',
  'can',
  'cancel',
  'check',
  'clear',
  'clone',
  'close',
  'collect',
  'compare',
  'compile',
  'compute',
  'configure',
  'confirm',
  'connect',
  // P1-04: the wizard suggests and chooses; guards require and refuse; errors are rethrown;
  // query limits measure.
  // P1-02: rate limits consume a request; tests migrate and wait; routers navigate; forms submit.
  'choose',
  'consume',
  'convert',
  'copy',
  'count',
  'create',
  'decode',
  // P1-08: the account hub archives stores.
  // P1-07: the audit log masks addresses and escapes search patterns.
  // P1-06: the team describes access, resends and revokes invitations, transfers ownership.
  'describe',
  'delete',
  'detect',
  'disable',
  'disconnect',
  'dismiss',
  'download',
  'emit',
  'enable',
  'encode',
  'enqueue',
  'escape',
  'ensure',
  'expect',
  'export',
  'extract',
  'fetch',
  'filter',
  'find',
  'format',
  'generate',
  'get',
  'group',
  'handle',
  'has',
  'hash',
  'import',
  'init',
  'invite',
  'is',
  'link',
  'list',
  'load',
  'log',
  'make',
  'map',
  'mark',
  'mask',
  'match',
  'measure',
  'merge',
  'migrate',
  'move',
  'navigate',
  'normalize',
  'notify',
  'open',
  'parse',
  'plan',
  'publish',
  'read',
  'record',
  'refuse',
  'refresh',
  'register',
  'reject',
  'release',
  'remove',
  'render',
  'replace',
  'report',
  'request',
  'require',
  'reserve',
  'reset',
  'resend',
  'resolve',
  'restore',
  'rethrow',
  'retry',
  'revoke',
  'run',
  'sanitize',
  'save',
  'scan',
  'schedule',
  'select',
  'send',
  'set',
  'should',
  'show',
  'sign',
  'sort',
  'split',
  'start',
  'stop',
  'submit',
  'subscribe',
  'suggest',
  'sum',
  'sync',
  'to',
  'toggle',
  'track',
  'transform',
  'transfer',
  'translate',
  'unwrap',
  'update',
  'upload',
  'use',
  'validate',
  'verify',
  'wait',
  'with',
  'wrap',
  'write',
];

/**
 * Regex (as an esquery literal) matching Tailwind classes tied to left/right instead of
 * start/end, with an optional variant prefix like `md:` or `hover:`.
 */
const PHYSICAL_DIRECTION_CLASSES =
  '/(^|[\\s:])(-?(m[lr]|p[lr]|scroll-[mp][lr]|left|right)-|(border-[lr]|rounded-([lr]|tl|tr|bl|br)|text-(left|right)|float-(left|right)|clear-(left|right))(-|\\s|$))/';

/** Rejects Tailwind classes tied to left/right (RTL). */
const PHYSICAL_DIRECTION_RULE = {
  selector: `Literal[value=${PHYSICAL_DIRECTION_CLASSES}], TemplateElement[value.raw=${PHYSICAL_DIRECTION_CLASSES}]`,
  message:
    'Physical-direction class (ml-, pr-, left-, text-left, rounded-l…) breaks RTL. Use the logical class (ms-, pe-, start-, text-start, rounded-s…).',
};

/** Rejects colours written in components instead of the design tokens (ADR-0006). */
const LITERAL_COLOR_RULES = [
  {
    selector:
      'Literal[value=/\\[#[0-9a-fA-F]{3,8}\\]/], TemplateElement[value.raw=/\\[#[0-9a-fA-F]{3,8}\\]/]',
    message:
      'Arbitrary colour in a class (e.g. bg-[#fff]). Use a design token class (bg-primary…) — see ADR-0006.',
  },
  {
    selector:
      'Property[key.name=/color|background|fill|stroke|border|shadow/i] > Literal[value=/^\\s*(#|rgba?\\(|hsla?\\(|oklch\\()/]',
    message: 'Literal colour in a style. Use var(--token) from tokens.css — see ADR-0006.',
  },
];

/** Props whose value is read by people or screen readers, so it must come from translations. */
const TEXT_PROPS =
  'label|title|placeholder|alt|aria-label|description|closeLabel|content|helper|error';

/** Rejects UI text written in components instead of coming from @zkzok/i18n (ADR-0005). */
const HARD_CODED_TEXT_RULES = [
  {
    selector: 'JSXText[value=/\\p{L}/u]',
    message: 'Hard-coded UI text. Take it from the translations (useI18n().t) — see ADR-0005.',
  },
  {
    selector: `JSXAttribute[name.name=/^(${TEXT_PROPS})$/] > Literal[value=/\\p{L}/u]`,
    message:
      'Hard-coded text in a text prop. Take it from the translations (useI18n().t) — see ADR-0005.',
  },
];

/** Function names: verb-first camelCase, or PascalCase for React components. */
const FUNCTION_NAME_PATTERN = `^((${FUNCTION_VERBS.join('|')})([A-Z0-9].*)?|[A-Z][A-Za-z0-9]*)$`;

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
      // Wrangler's local state and bundles (P3-02).
      '**/.wrangler/**',
      // The storefront's built islands (P3-05a): esbuild's minified output, not committed.
      'apps/storefront/public/islands/**',
      '**/*.d.ts',
      'docs/**',
      '**/test/fixtures/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: { jsdoc },
    settings: { jsdoc: { mode: 'typescript' } },
    rules: {
      // Rule 4 — every exported function, class and method carries a TSDoc comment.
      'jsdoc/require-jsdoc': [
        'error',
        {
          publicOnly: true,
          require: {
            FunctionDeclaration: true,
            ArrowFunctionExpression: true,
            FunctionExpression: true,
            ClassDeclaration: true,
            MethodDefinition: true,
          },
        },
      ],
      'jsdoc/require-description': ['error', { contexts: ['any'] }],
      'jsdoc/require-param': ['error', { checkDestructured: false }],
      'jsdoc/require-param-description': 'error',
      'jsdoc/require-returns': ['error', { checkGetters: false }],
      'jsdoc/require-returns-description': 'error',
      'jsdoc/require-param-type': 'off',
      'jsdoc/require-returns-type': 'off',
      'jsdoc/check-tag-names': [
        'error',
        { definedTags: ['remarks', 'module', 'see', 'throws', 'example', 'internal'] },
      ],
      'jsdoc/no-types': 'error',

      // Rule 4 — names that say what the function does.
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: 'function',
          format: ['camelCase', 'PascalCase'],
          custom: { regex: FUNCTION_NAME_PATTERN, match: true },
        },
        {
          // The one exception: `t`, the translate function from `useI18n()` (ADR-0005).
          selector: 'variable',
          types: ['function'],
          filter: { regex: '^t$', match: true },
          format: null,
        },
        {
          selector: 'variable',
          types: ['function'],
          format: ['camelCase', 'PascalCase'],
          custom: { regex: FUNCTION_NAME_PATTERN, match: true },
        },
        { selector: 'typeLike', format: ['PascalCase'] },
        {
          selector: 'variable',
          format: ['camelCase', 'UPPER_CASE', 'PascalCase'],
          leadingUnderscore: 'allow',
        },
      ],
      'id-denylist': ['error', 'data', 'info', 'tmp', 'temp', 'foo', 'bar', 'stuff', 'thing'],

      'no-console': ['error', { allow: ['warn', 'error'] }],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
    },
  },
  {
    // RTL classes, hard-coded UI text and literal colours in components, the gallery and apps.
    // See CLAUDE.md, ADR-0005 and ADR-0006.
    files: ['packages/ui/**/*.{ts,tsx}', 'apps/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        PHYSICAL_DIRECTION_RULE,
        ...HARD_CODED_TEXT_RULES,
        ...LITERAL_COLOR_RULES,
      ],
    },
  },
  {
    // Tests: descriptive `it(...)` names replace TSDoc.
    files: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}', '**/*.e2e.ts', '**/test/**', '**/e2e/**'],
    rules: {
      'jsdoc/require-jsdoc': 'off',
      '@typescript-eslint/naming-convention': 'off',
      'no-restricted-syntax': 'off',
    },
  },
  {
    // UI and app tests render sample text on purpose, but the RTL class rule still applies.
    files: [
      'packages/ui/**/*.{test,spec}.{ts,tsx}',
      'packages/ui/{test,e2e}/**',
      'apps/**/*.{test,spec}.{ts,tsx}',
      'apps/**/{test,e2e}/**',
    ],
    rules: { 'no-restricted-syntax': ['error', PHYSICAL_DIRECTION_RULE] },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // The phone app's tool configs (Metro, Babel, Jest) are CommonJS: Metro loads its config
    // with require() and offers no ESM form (P6-01).
    files: ['apps/mobile/*.config.cjs'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
