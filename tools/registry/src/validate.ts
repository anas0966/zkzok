/**
 * Checks the registry for duplicated or undocumented functions.
 * @module registry
 */
import { findSimilarNames } from './similarity.ts';
import type { Registry, RegistryIssue } from './types.ts';

/**
 * Formats an entry as `name (file:line)` for issue messages.
 *
 * @param entry - The entry to describe.
 * @param entry.name - Function name.
 * @param entry.file - Declaring file.
 * @param entry.line - Declaring line.
 * @returns The location string.
 */
export function formatEntryLocation(entry: { name: string; file: string; line: number }): string {
  return `${entry.name} (${entry.file}:${String(entry.line)})`;
}

/**
 * Validates the registry against CLAUDE.md rules 2–4:
 * no name declared twice, no synonymous names, no broken `@see`, no missing summary.
 *
 * @param registry - The linked registry.
 * @returns All issues found; an empty list means the registry is valid.
 * @see findSimilarNames - detects synonymous names.
 * @see formatEntryLocation - formats locations in messages.
 */
export function validateRegistry(registry: Registry): RegistryIssue[] {
  const issues: RegistryIssue[] = [];
  const byName = new Map<string, typeof registry.entries>();
  for (const entry of registry.entries)
    byName.set(entry.name, [...(byName.get(entry.name) ?? []), entry]);

  for (const [name, entries] of byName) {
    if (entries.length > 1) {
      issues.push({
        kind: 'duplicate-name',
        message: `"${name}" is declared ${String(entries.length)} times: ${entries.map(formatEntryLocation).join(', ')}. Reuse one of them or give them names that say how they differ.`,
      });
    }
  }

  for (const group of findSimilarNames(registry.entries)) {
    issues.push({
      kind: 'similar-name',
      message: `Synonymous names: ${group.map(formatEntryLocation).join(', ')}. They likely do the same thing — merge them or rename to show the difference.`,
    });
  }

  for (const entry of registry.entries) {
    if (entry.summary === '') {
      issues.push({
        kind: 'missing-summary',
        message: `${formatEntryLocation(entry)} has no TSDoc description.`,
      });
    }
    for (const ref of entry.see) {
      if (!byName.has(ref.target)) {
        issues.push({
          kind: 'broken-see',
          message: `${formatEntryLocation(entry)} has @see ${ref.target}, which is not a registered function.`,
        });
      }
    }
  }
  return issues;
}
