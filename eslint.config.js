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
  'compute',
  'configure',
  'confirm',
  'connect',
  'convert',
  'copy',
  'count',
  'create',
  'decode',
  'delete',
  'detect',
  'disable',
  'disconnect',
  'download',
  'emit',
  'enable',
  'encode',
  'enqueue',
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
  'match',
  'merge',
  'move',
  'normalize',
  'notify',
  'open',
  'parse',
  'plan',
  'publish',
  'read',
  'record',
  'refresh',
  'register',
  'reject',
  'release',
  'remove',
  'render',
  'replace',
  'report',
  'request',
  'reserve',
  'reset',
  'resolve',
  'restore',
  'retry',
  'run',
  'sanitize',
  'save',
  'scan',
  'schedule',
  'select',
  'send',
  'set',
  'should',
  'sign',
  'sort',
  'split',
  'start',
  'stop',
  'subscribe',
  'sum',
  'sync',
  'to',
  'toggle',
  'track',
  'transform',
  'translate',
  'unwrap',
  'update',
  'upload',
  'use',
  'validate',
  'verify',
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

/** Function names: verb-first camelCase, or PascalCase for React components. */
const FUNCTION_NAME_PATTERN = `^((${FUNCTION_VERBS.join('|')})([A-Z0-9].*)?|[A-Z][A-Za-z0-9]*)$`;

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.turbo/**',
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
    // RTL: physical-direction Tailwind classes break Arabic layouts. Use logical ones
    // (ms-/me-/ps-/pe-/start-/end-/text-start/rounded-s…). See CLAUDE.md and ADR-0006.
    files: ['packages/ui/**/*.{ts,tsx}', 'apps/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `Literal[value=${PHYSICAL_DIRECTION_CLASSES}], TemplateElement[value.raw=${PHYSICAL_DIRECTION_CLASSES}]`,
          message:
            'Physical-direction class (ml-, pr-, left-, text-left, rounded-l…) breaks RTL. Use the logical class (ms-, pe-, start-, text-start, rounded-s…).',
        },
      ],
    },
  },
  {
    // Tests: descriptive `it(...)` names replace TSDoc.
    files: ['**/*.test.{ts,tsx}', '**/*.spec.{ts,tsx}', '**/*.e2e.ts', '**/test/**', '**/e2e/**'],
    rules: {
      'jsdoc/require-jsdoc': 'off',
      '@typescript-eslint/naming-convention': 'off',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
);
