/**
 * Environment configuration, validated with Zod at start-up (ADR-0010 versions, P0-12).
 * Errors name the invalid variables but never print their values, which may be secrets.
 * @module config
 */
import type { z } from 'zod';

/** Thrown when the environment does not match the schema; lists every invalid variable. */
export class ConfigError extends Error {
  /** Names of the invalid or missing variables, sorted. */
  readonly variables: readonly string[];

  /**
   * Builds the error from the invalid variables and their problems.
   *
   * @param problems - Variable name → what is wrong with it (never its value).
   */
  constructor(problems: ReadonlyMap<string, string>) {
    const variables = [...problems.keys()].sort();
    super(
      `Invalid configuration (${String(variables.length)}):\n${variables
        .map((name) => `  - ${name}: ${problems.get(name) ?? ''}`)
        .join('\n')}`,
    );
    this.name = 'ConfigError';
    this.variables = variables;
  }
}

/**
 * Parses environment variables with a Zod object schema: coerces types, applies defaults,
 * and collects every problem before failing.
 *
 * @param schema - Zod object describing the variables.
 * @param environment - The variables, usually `process.env`.
 * @returns The typed configuration.
 * @throws ConfigError listing each invalid or missing variable by name, without values.
 */
export function loadConfig<S extends z.ZodObject>(
  schema: S,
  environment: Readonly<Record<string, string | undefined>>,
): z.infer<S> {
  const result = schema.safeParse(environment, { reportInput: false });
  if (result.success) return result.data;
  const problems = new Map<string, string>();
  for (const issue of result.error.issues) {
    const name = String(issue.path[0] ?? '(root)');
    if (!problems.has(name)) problems.set(name, issue.message);
  }
  throw new ConfigError(problems);
}
