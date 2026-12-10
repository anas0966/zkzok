/**
 * The base of every refused service request: a stable `code` (and the input `field` at
 * fault) that the GraphQL API passes to the admin; anything else is an internal error.
 * Each module narrows `Code` to its own reasons (`class AccessError extends ServiceError<AccessErrorCode>`).
 * @module core
 */
import type { ZodType, output } from 'zod';

/** A refused service request: a stable `code`, and the input `field` at fault. */
export class ServiceError<Code extends string = string> extends Error {
  /** Stable reason, e.g. `NOT_FOUND`, `FORBIDDEN`, `VALIDATION`. */
  readonly code: Code;
  /** The input field at fault, for validation errors. */
  readonly field: string | undefined;

  /**
   * Records why a service request was refused.
   *
   * @param code - The reason.
   * @param field - The input field at fault, if any.
   */
  constructor(code: Code, field?: string) {
    super(field ? `${code}: ${field}` : code);
    this.name = new.target.name;
    this.code = code;
    this.field = field;
  }
}

/**
 * Validates a service's input, turning the first issue into a `VALIDATION` error that names
 * its field by path (`variants.2.sku`), so the admin can point at it.
 *
 * @param schema - The expected shape (a Zod schema).
 * @param input - What the client sent.
 * @param refuse - Builds the module's error, e.g. `(field) => new CatalogError('VALIDATION', field)`.
 * @returns The parsed value.
 * @throws What `refuse` builds.
 */
export function parseServiceInput<S extends ZodType>(
  schema: S,
  input: unknown,
  refuse: (field: string | undefined) => ServiceError,
): output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const path = parsed.error.issues[0]?.path ?? [];
  throw refuse(path.length > 0 ? path.map(String).join('.') : undefined);
}

/** What the PostgreSQL driver puts on a failed query's error. */
interface DriverError {
  code?: unknown;
  constraint_name?: unknown;
  constraint?: unknown;
}

/**
 * Tells whether a database error is a unique-key violation (PostgreSQL 23505), optionally of
 * one constraint or index.
 *
 * @param error - What the query threw (Drizzle wraps the driver error in `cause`).
 * @param constraint - The constraint's or index's name, to tell several apart.
 * @returns True for that duplicate key.
 */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const record = error as (DriverError & { cause?: DriverError }) | null;
  const found = record?.code === '23505' ? record : record?.cause;
  if (found?.code !== '23505') return false;
  return constraint === undefined || (found.constraint_name ?? found.constraint) === constraint;
}
