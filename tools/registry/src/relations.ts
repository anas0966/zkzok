/**
 * Links collected functions into a call graph and module dependency map.
 * @module registry
 */
import type { CollectedFunction } from './collect.ts';
import type { Registry, RegistryEntry } from './types.ts';

/**
 * Computes, for each module, the other modules its functions call.
 *
 * @param entries - Linked registry entries.
 * @returns Map of module name to sorted list of modules it depends on.
 */
export function buildModuleDependencies(
  entries: readonly RegistryEntry[],
): Record<string, string[]> {
  const moduleOf = new Map(entries.map((e) => [e.id, e.module]));
  const deps: Record<string, Set<string>> = {};
  for (const entry of entries) {
    const set = (deps[entry.module] ??= new Set());
    for (const callee of entry.calls) {
      const target = moduleOf.get(callee);
      if (target !== undefined && target !== entry.module) set.add(target);
    }
  }
  return Object.fromEntries(
    Object.keys(deps)
      .sort()
      .map((m) => [m, [...(deps[m] ?? [])].sort()]),
  );
}

/**
 * Resolves call keys to registry ids, fills `calls` and `calledBy`,
 * and returns the sorted registry.
 * Calls to functions outside the registry (libraries, private helpers) are dropped.
 *
 * @param collected - Output of `collectExportedFunctions`.
 * @returns The linked registry.
 * @see collectExportedFunctions - produces the input.
 * @see buildModuleDependencies - derives module edges from the links.
 */
export function linkFunctionCalls(collected: readonly CollectedFunction[]): Registry {
  const idByKey = new Map(collected.map((c) => [c.key, c.entry.id]));
  const byId = new Map<string, RegistryEntry>();
  for (const { entry } of collected) byId.set(entry.id, entry);

  for (const { entry, callKeys } of collected) {
    const calls = new Set<string>();
    for (const key of callKeys) {
      const id = idByKey.get(key);
      if (id !== undefined && id !== entry.id) calls.add(id);
    }
    entry.calls = [...calls].sort();
    for (const calleeId of entry.calls) byId.get(calleeId)?.calledBy.push(entry.id);
  }

  const entries = collected
    .map((c) => c.entry)
    .sort((a, b) => a.id.localeCompare(b.id) || a.file.localeCompare(b.file));
  for (const entry of entries) entry.calledBy = [...new Set(entry.calledBy)].sort();
  return { entries, moduleDependencies: buildModuleDependencies(entries) };
}
