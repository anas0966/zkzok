/**
 * The base of every refused service request: a stable `code` (and the input `field` at
 * fault) that the GraphQL API passes to the admin; anything else is an internal error.
 * Each module narrows `Code` to its own reasons (`class AccessError extends ServiceError<AccessErrorCode>`).
 * @module core
 */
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
