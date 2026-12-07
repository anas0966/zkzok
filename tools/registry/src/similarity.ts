/**
 * Detects function names that differ only by a synonymous verb
 * (`getOrder` vs `fetchOrder`), a sign of duplicated logic.
 * @module registry
 */
import type { RegistryEntry } from './types.ts';

/**
 * Groups of verbs that mean the same thing. The first verb of each group is
 * the canonical form used for comparison.
 */
export const SYNONYM_VERB_GROUPS: readonly (readonly string[])[] = [
  ['get', 'fetch', 'load', 'read', 'retrieve', 'find'],
  ['create', 'make', 'add', 'new'],
  ['delete', 'remove'],
  ['calculate', 'compute'],
  ['validate', 'verify', 'check'],
  ['convert', 'transform', 'to'],
  ['update', 'edit', 'modify'],
];

/**
 * Splits a camelCase or PascalCase name into lowercase words.
 *
 * @param name - The identifier.
 * @returns Its words, e.g. `fetchOrderById` → `['fetch', 'order', 'by', 'id']`.
 */
export function splitIdentifierWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Replaces the leading verb of a name with its canonical synonym, so names
 * with the same meaning produce the same key.
 *
 * @param name - The function name.
 * @returns The normalised key, e.g. `fetchOrderById` → `get order by id`.
 * @see splitIdentifierWords - splits the name into words.
 */
export function normalizeFunctionName(name: string): string {
  const words = splitIdentifierWords(name);
  const verb = words[0];
  const group = SYNONYM_VERB_GROUPS.find((g) => verb !== undefined && g.includes(verb));
  if (group?.[0] !== undefined) words[0] = group[0];
  return words.join(' ');
}

/**
 * Finds groups of registered functions whose names normalise to the same key
 * but are written differently.
 *
 * @param entries - Registry entries to compare.
 * @returns Groups of two or more entries with synonymous names.
 * @see normalizeFunctionName - builds the comparison key.
 */
export function findSimilarNames(entries: readonly RegistryEntry[]): RegistryEntry[][] {
  const byKey = new Map<string, RegistryEntry[]>();
  for (const entry of entries) {
    const key = normalizeFunctionName(entry.name);
    byKey.set(key, [...(byKey.get(key) ?? []), entry]);
  }
  return [...byKey.values()].filter((group) => new Set(group.map((e) => e.name)).size > 1);
}
