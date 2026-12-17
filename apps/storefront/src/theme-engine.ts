/**
 * The storefront's Liquid engine (LiquidJS, ADR-0020): safe for many tenants by default.
 * @module storefront
 */
import { Liquid } from 'liquidjs';

/** Limits that stop a costly template with an error instead of stalling the Worker. */
const THEME_RENDER_LIMITS = {
  /** Longest template source, in characters. */
  parseLimit: 1_000_000,
  /** Longest render, in milliseconds. */
  renderLimit: 200,
  /** Most memory a render may build (LiquidJS units: characters and array items). */
  memoryLimit: 10_000_000,
} as const;

/** What an engine renders: its templates and how it translates. */
export interface ThemeEngineOptions {
  /** Templates by name (`layout.liquid`, `pages/not-found.liquid`…), kept in memory. */
  readonly templates: Readonly<Record<string, string>>;
  /**
   * Translates a message key for the `t` filter, with its named arguments:
   * `{{ 'products.count' | t: count: 3 }}`.
   */
  readonly translate: (key: string, values: Readonly<Record<string, ThemeValue>>) => string;
  /** More filters, by name (the theme's `money`…). */
  readonly filters?: Readonly<Record<string, (value: unknown, ...args: unknown[]) => unknown>>;
}

/** A value a message may take from a template. */
type ThemeValue = string | number | boolean | null;

/**
 * Reads a filter's named arguments: LiquidJS passes `name: value` as `[name, value]` pairs.
 * Only text, numbers and booleans are kept, so no object reaches a message.
 *
 * @param args - The filter's arguments after its input.
 * @returns The named values.
 */
function readNamedArguments(args: readonly unknown[]): Record<string, ThemeValue> {
  const values: Record<string, ThemeValue> = {};
  for (const arg of args) {
    if (!Array.isArray(arg) || typeof arg[0] !== 'string') continue;
    const value: unknown = arg[1];
    if (['string', 'number', 'boolean'].includes(typeof value) || value === null) {
      values[arg[0]] = value as ThemeValue;
    }
  }
  return values;
}

/**
 * Creates a Liquid engine that escapes every output (`| raw` opts out), reads only an
 * object's own properties (no `constructor` or `__proto__`), knows only its own filters, and
 * stops at the render limits. Templates come from memory, never from a file system.
 *
 * @param options - Templates, translator and the theme's filters.
 * @returns The engine; parsed templates are cached in it.
 * @see renderPlatformPage - renders the platform's own pages with it.
 */
export function createThemeEngine(options: ThemeEngineOptions): Liquid {
  const engine = new Liquid({
    templates: { ...options.templates },
    extname: '.liquid',
    outputEscape: 'escape',
    ownPropertyOnly: true,
    strictFilters: true,
    cache: true,
    ...THEME_RENDER_LIMITS,
  });
  engine.registerFilter('t', (key: unknown, ...args: unknown[]) =>
    options.translate(String(key), readNamedArguments(args)),
  );
  for (const [name, filter] of Object.entries(options.filters ?? {})) {
    engine.registerFilter(name, filter);
  }
  return engine;
}
