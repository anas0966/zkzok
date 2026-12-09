/**
 * Query limits for the GraphQL API (ADR-0013): depth, aliases and cost, as validation rules
 * on graphql 17 (graphql-armor requires graphql 16, and two copies break the schema). With
 * the parser's token limit they stop oversized or abusive queries before execution.
 * @module graphql
 */
import {
  GraphQLError,
  Kind,
  type ASTVisitor,
  type FragmentDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';

/** The limits the API applies; generous for the admin, tight against abuse. */
export const QUERY_LIMITS = {
  /** Nesting of fields, e.g. `stores { account { stores { … } } }`. */
  maxDepth: 8,
  /** Aliased fields in one query (aliases multiply work on one field). */
  maxAliases: 15,
  /** Fields selected in total, fragments expanded. */
  maxCost: 1000,
  /** Tokens the parser accepts before giving up. */
  maxTokens: 2000,
} as const;

/** What a walk over a selection set measures. */
interface SelectionMeasure {
  readonly depth: number;
  readonly fields: number;
  readonly aliases: number;
}

/**
 * Measures a selection set: deepest nesting, fields and aliases, fragments expanded once
 * per path (cycles are rejected by graphql's own NoFragmentCycles rule).
 *
 * @param selectionSet - Where to start.
 * @param getFragment - Looks up named fragments.
 * @param visiting - Fragments on the current path, to stop on cycles.
 * @returns The measure.
 */
function measureSelectionSet(
  selectionSet: SelectionSetNode,
  getFragment: (name: string) => FragmentDefinitionNode | null | undefined,
  visiting: ReadonlySet<string> = new Set(),
): SelectionMeasure {
  let depth = 0;
  let fields = 0;
  let aliases = 0;
  for (const selection of selectionSet.selections) {
    let inner: SelectionMeasure;
    if (selection.kind === Kind.FIELD) {
      fields += 1;
      if (selection.alias) aliases += 1;
      inner = selection.selectionSet
        ? measureSelectionSet(selection.selectionSet, getFragment, visiting)
        : { depth: 0, fields: 0, aliases: 0 };
      depth = Math.max(depth, inner.depth + 1);
    } else {
      let set: SelectionSetNode | undefined;
      let next = visiting;
      if (selection.kind === Kind.INLINE_FRAGMENT) {
        set = selection.selectionSet;
      } else {
        const name = selection.name.value;
        if (visiting.has(name)) continue;
        set = getFragment(name)?.selectionSet;
        next = new Set([...visiting, name]);
      }
      if (!set) continue;
      inner = measureSelectionSet(set, getFragment, next);
      depth = Math.max(depth, inner.depth);
    }
    fields += inner.fields;
    aliases += inner.aliases;
  }
  return { depth, fields, aliases };
}

/**
 * Builds a rule that measures each operation and reports when a limit is passed.
 *
 * @param check - Returns an error message when the measure is over the limit.
 * @returns The validation rule.
 */
function createOperationLimitRule(
  check: (measure: SelectionMeasure) => string | null,
): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operation) {
      const measure = measureSelectionSet(operation.selectionSet, (name) =>
        context.getFragment(name),
      );
      const message = check(measure);
      if (message) {
        context.reportError(
          new GraphQLError(message, {
            nodes: [operation],
            extensions: { code: 'QUERY_TOO_COMPLEX' },
          }),
        );
      }
    },
  });
}

/**
 * Rejects operations nested deeper than `maxDepth` fields.
 *
 * @param maxDepth - Deepest allowed nesting.
 * @returns The validation rule.
 * @see createQueryLimitRules - applies it with the API's limits.
 */
export function createDepthLimitRule(maxDepth: number): ValidationRule {
  return createOperationLimitRule(({ depth }) =>
    depth > maxDepth ? `Query depth ${String(depth)} exceeds ${String(maxDepth)}.` : null,
  );
}

/**
 * Rejects operations with more than `maxAliases` aliased fields.
 *
 * @param maxAliases - Most aliases allowed.
 * @returns The validation rule.
 */
export function createAliasLimitRule(maxAliases: number): ValidationRule {
  return createOperationLimitRule(({ aliases }) =>
    aliases > maxAliases
      ? `Query uses ${String(aliases)} aliases; at most ${String(maxAliases)}.`
      : null,
  );
}

/**
 * Rejects operations selecting more than `maxCost` fields in total (fragments expanded).
 *
 * @param maxCost - Most fields allowed.
 * @returns The validation rule.
 */
export function createCostLimitRule(maxCost: number): ValidationRule {
  return createOperationLimitRule(({ fields }) =>
    fields > maxCost ? `Query cost ${String(fields)} exceeds ${String(maxCost)}.` : null,
  );
}

/**
 * The three rules with the API's limits.
 *
 * @returns Depth, alias and cost rules.
 * @see createDepthLimitRule - and the alias and cost rules it combines.
 */
export function createQueryLimitRules(): ValidationRule[] {
  return [
    createDepthLimitRule(QUERY_LIMITS.maxDepth),
    createAliasLimitRule(QUERY_LIMITS.maxAliases),
    createCostLimitRule(QUERY_LIMITS.maxCost),
  ];
}
