/**
 * Joins and de-duplicates Tailwind classes for components.
 * @module ui
 */
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { TEXT_STYLE_NAMES } from '../tokens/text-styles.ts';

/**
 * tailwind-merge that knows the Figma text style utilities (`text-heading-h1`…) are
 * font-size classes. Without this it treats them as text colours and silently drops
 * `text-heading-h1` when merged with `text-muted-foreground`.
 */
const mergeTailwindClasses = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: [...TEXT_STYLE_NAMES] }] } },
});

/**
 * Joins class names (strings, arrays, conditional objects) and resolves Tailwind
 * conflicts so the last class wins, e.g. a caller's `bg-brand` over a default `bg-primary`.
 *
 * @param inputs - Class values in increasing priority.
 * @returns One class string.
 */
export function mergeClassNames(...inputs: ClassValue[]): string {
  return mergeTailwindClasses(clsx(inputs));
}
