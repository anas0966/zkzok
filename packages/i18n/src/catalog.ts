/**
 * Checks that a translation catalog matches the reference one.
 * @module i18n
 */
import { parse, TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import type { MessageCatalog } from './translator.ts';

/** One difference between a catalog and the reference. */
export interface CatalogProblem {
  /** The message key. */
  readonly key: string;
  /** What is wrong. */
  readonly problem: 'missing' | 'extra' | 'arguments' | 'syntax';
  /** Details for `arguments` and `syntax`. */
  readonly detail?: string;
}

/**
 * Collects the argument names of a parsed ICU message, including nested ones.
 *
 * @param elements - Parsed message elements.
 * @param names - Set to add the names to.
 * @returns The same set.
 */
function collectArgumentNames(
  elements: readonly MessageFormatElement[],
  names = new Set<string>(),
): Set<string> {
  for (const element of elements) {
    if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
    names.add(element.value);
    if (element.type === TYPE.plural || element.type === TYPE.select) {
      for (const option of Object.values(element.options))
        collectArgumentNames(option.value, names);
    }
    if (element.type === TYPE.tag) collectArgumentNames(element.children, names);
  }
  return names;
}

/**
 * Lists the argument names of an ICU message, sorted, as `{a}, {b}`.
 *
 * @param message - The ICU message.
 * @returns The names, or throws when the message does not parse.
 * @throws Error when the ICU syntax is invalid.
 */
function listArgumentNames(message: string): string {
  return [...collectArgumentNames(parse(message))]
    .sort()
    .map((name) => `{${name}}`)
    .join(', ');
}

/**
 * Compares a catalog with the reference: keys missing or extra, messages whose arguments
 * differ (plural branches may differ, e.g. Arabic has six), and messages that do not parse.
 * Use it in each app's tests for its own catalogs.
 *
 * @param reference - The reference catalog (English).
 * @param other - The catalog to check.
 * @returns Problems sorted by key; empty when the catalogs match.
 */
export function compareCatalogs(
  reference: MessageCatalog,
  other: MessageCatalog,
): CatalogProblem[] {
  const problems: CatalogProblem[] = [];
  const keys = [...new Set([...Object.keys(reference), ...Object.keys(other)])].sort();
  for (const key of keys) {
    const expected = reference[key];
    const found = other[key];
    if (found === undefined) {
      problems.push({ key, problem: 'missing' });
      continue;
    }
    if (expected === undefined) {
      problems.push({ key, problem: 'extra' });
      continue;
    }
    let foundNames: string;
    try {
      foundNames = listArgumentNames(found);
    } catch (error) {
      problems.push({ key, problem: 'syntax', detail: String(error) });
      continue;
    }
    const expectedNames = listArgumentNames(expected);
    if (expectedNames !== foundNames) {
      problems.push({
        key,
        problem: 'arguments',
        detail: `expected ${expectedNames || 'none'}, found ${foundNames || 'none'}`,
      });
    }
  }
  return problems;
}
