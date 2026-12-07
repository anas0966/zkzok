/**
 * Types and validation for the Figma variables export (packages/ui/src/tokens/figma-export.json).
 * @module design-tokens
 */

/** A value that points to another variable by name. */
export interface FigmaAlias {
  /** Name of the referenced variable, e.g. `zinc/950`. */
  readonly alias: string;
}

/** A variable value in one mode: a literal or an alias. */
export type FigmaValue = string | number | FigmaAlias;

/** One variable with its value per mode. */
export interface FigmaVariable {
  /** Variable name, e.g. `background` or `font-size/xs`. */
  readonly name: string;
  /** Figma resolved type. */
  readonly type: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN';
  /** Value per mode name, e.g. `{ Light: …, Dark: … }`. */
  readonly values: Readonly<Record<string, FigmaValue>>;
}

/** A variable collection with its modes. */
export interface FigmaCollection {
  /** Collection name, e.g. `Color`. */
  readonly name: string;
  /** Mode names, e.g. `['Light', 'Dark']`. */
  readonly modes: readonly string[];
  /** Variables in the collection. */
  readonly variables: readonly FigmaVariable[];
}

/** Line height or letter spacing as Figma stores it. */
export interface FigmaMeasure {
  /** `PERCENT` of the font size, or `PIXELS`. */
  readonly unit: 'PERCENT' | 'PIXELS' | 'AUTO';
  /** The amount in that unit. */
  readonly value: number;
}

/** A Figma text style and the variables bound to it. */
export interface FigmaTextStyle {
  /** Style name, e.g. `Heading/H1`. */
  readonly name: string;
  /** Font style name, e.g. `Semi Bold`. */
  readonly fontStyle: string;
  /** Font size in pixels (English mode). */
  readonly fontSize: number;
  /** Line height. */
  readonly lineHeight: FigmaMeasure;
  /** Letter spacing. */
  readonly letterSpacing: FigmaMeasure;
  /** Variables bound to style fields, e.g. `{ fontSize: 'font-size/4xl' }`. */
  readonly bound: Readonly<Record<string, string>>;
}

/** One shadow layer of an effect style. */
export interface FigmaShadow {
  /** Effect type; only `DROP_SHADOW` is used. */
  readonly type: string;
  /** Colour as `#rrggbbaa`. */
  readonly color: string | null;
  /** Offset in pixels. */
  readonly offset: { readonly x: number; readonly y: number };
  /** Blur radius in pixels. */
  readonly radius: number;
  /** Spread in pixels. */
  readonly spread: number;
}

/** A Figma effect style. */
export interface FigmaEffectStyle {
  /** Style name, e.g. `Shadow/md`. */
  readonly name: string;
  /** Shadow layers, top to bottom. */
  readonly effects: readonly FigmaShadow[];
}

/** The whole export. */
export interface FigmaExport {
  /** Variable collections. */
  readonly collections: readonly FigmaCollection[];
  /** Text styles. */
  readonly textStyles: readonly FigmaTextStyle[];
  /** Effect styles. */
  readonly effectStyles: readonly FigmaEffectStyle[];
}

/** Collections the generator needs, by name. */
export const REQUIRED_COLLECTIONS = ['Primitives', 'Color', 'Spacing', 'Typography'] as const;

/**
 * Checks that a parsed JSON value has the shape of a Figma export and returns it typed.
 * Only the fields the generator relies on are checked, so a renamed collection or a
 * missing mode fails loudly instead of producing broken CSS.
 *
 * @param input - The parsed JSON.
 * @returns The typed export.
 * @throws Error naming the first missing collection, mode or list.
 * @see findCollection - looks up each required collection.
 */
export function parseFigmaExport(input: unknown): FigmaExport {
  const candidate = input as Partial<FigmaExport> | null;
  const isList = (value: unknown): boolean => Array.isArray(value);
  if (
    !candidate ||
    !isList(candidate.collections) ||
    !isList(candidate.textStyles) ||
    !isList(candidate.effectStyles)
  ) {
    throw new Error('Figma export must have collections, textStyles and effectStyles arrays.');
  }
  const figma = candidate as FigmaExport;
  for (const name of REQUIRED_COLLECTIONS) {
    if (!figma.collections.some((c) => c.name === name))
      throw new Error(`Figma export is missing the "${name}" collection.`);
  }
  const requiredModes: readonly (readonly [string, readonly string[]])[] = [
    ['Color', ['Light', 'Dark']],
    ['Typography', ['English', 'Arabic']],
  ];
  for (const [collectionName, modes] of requiredModes) {
    const collection = findCollection(figma, collectionName);
    for (const mode of modes) {
      if (!collection.modes.includes(mode))
        throw new Error(`Collection "${collectionName}" is missing mode "${mode}".`);
    }
  }
  return figma;
}

/**
 * Finds a collection by name.
 *
 * @param figma - The export.
 * @param name - Collection name.
 * @returns The collection.
 * @throws Error when it does not exist.
 */
export function findCollection(figma: FigmaExport, name: string): FigmaCollection {
  const collection = figma.collections.find((c) => c.name === name);
  if (!collection) throw new Error(`Collection "${name}" not found.`);
  return collection;
}

/**
 * Resolves a variable's value in a mode, following aliases to a literal.
 * Aliases may point into another collection; a single-mode target uses its only mode.
 *
 * @param figma - The export.
 * @param variable - The variable to resolve.
 * @param mode - Mode name in the variable's own collection.
 * @returns The literal value.
 * @throws Error on a missing mode, a missing alias target or an alias cycle.
 */
export function resolveVariableValue(
  figma: FigmaExport,
  variable: FigmaVariable,
  mode: string,
): string | number {
  const seen = new Set<string>();
  let current = variable.values[mode];
  while (current !== undefined && typeof current === 'object') {
    const targetName = current.alias;
    if (seen.has(targetName)) throw new Error(`Alias cycle at "${targetName}".`);
    seen.add(targetName);
    const owner = figma.collections.find((c) => c.variables.some((v) => v.name === targetName));
    const target = owner?.variables.find((v) => v.name === targetName);
    if (!owner || !target)
      throw new Error(`Alias target "${targetName}" not found (from "${variable.name}").`);
    current = target.values[owner.modes.includes(mode) ? mode : (owner.modes[0] ?? mode)];
  }
  if (current === undefined) throw new Error(`"${variable.name}" has no value for mode "${mode}".`);
  return current;
}
