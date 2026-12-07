/**
 * Shared types for the code registry generator.
 * @module registry
 */

/** One documented parameter of a registered function. */
export interface RegistryParam {
  /** Parameter name as written in the signature. */
  readonly name: string;
  /** Description taken from the `@param` tag. */
  readonly description: string;
}

/** A `@see` reference from one function to another. */
export interface RegistrySeeRef {
  /** Name of the referenced function. */
  readonly target: string;
  /** Why the functions are related, from the tag text after the dash. */
  readonly reason: string;
}

/** Everything the registry records about one exported function. */
export interface RegistryEntry {
  /** Unique id: `<module>.<name>`. */
  readonly id: string;
  /** Function name. */
  readonly name: string;
  /** Module that owns the function (see `resolveModuleName`). */
  readonly module: string;
  /** Repo-relative path of the file that declares it. */
  readonly file: string;
  /** 1-based line of the declaration. */
  readonly line: number;
  /** Signature without the body, e.g. `(id: string): Promise<Order>`. */
  readonly signature: string;
  /** First paragraph of the TSDoc comment. */
  readonly summary: string;
  /** Documented parameters. */
  readonly params: readonly RegistryParam[];
  /** Text of the `@returns` tag. */
  readonly returns: string;
  /** Texts of `@throws` tags. */
  readonly throws: readonly string[];
  /** `@see` references. */
  readonly see: readonly RegistrySeeRef[];
  /** Ids of registered functions this one calls. */
  calls: string[];
  /** Ids of registered functions that call this one. */
  calledBy: string[];
}

/** A problem that makes the registry invalid. */
export interface RegistryIssue {
  /** Machine-readable kind of the problem. */
  readonly kind: 'duplicate-name' | 'similar-name' | 'broken-see' | 'missing-summary';
  /** Human-readable explanation, naming the functions involved. */
  readonly message: string;
}

/** The complete registry for the repository. */
export interface Registry {
  /** All entries, sorted by id. */
  readonly entries: RegistryEntry[];
  /** For each module, the other modules it calls into, sorted. */
  readonly moduleDependencies: Record<string, string[]>;
}
