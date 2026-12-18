/**
 * Choosing a product's variant (P3-05a): which variant the chosen option values name, and
 * which values can still be bought with the others chosen. The Worker uses it to render the
 * product page for `?variant=` or `?option0=…` (no JavaScript), and the `variant-picker`
 * island uses the same code in the browser (ADR-0021), so both always agree.
 * @module storefront
 */

/** A variant as choosing needs it. */
export interface SelectableVariant {
  readonly id: string;
  /** Its value of each option, in option order. */
  readonly optionValues: readonly string[];
  readonly available: boolean;
}

/** An option as choosing needs it. */
export interface SelectableOption {
  readonly name: string;
  readonly values: readonly { readonly value: string; readonly label: string }[];
}

/** An option value as the page shows it. */
export interface OptionChoice {
  readonly value: string;
  readonly label: string;
  readonly selected: boolean;
  /** Whether a variant that can be bought has it, with the other options as chosen. */
  readonly available: boolean;
}

/**
 * Finds the variant with exactly the chosen value of every option.
 *
 * @param variants - The product's variants.
 * @param selected - The chosen value of each option, in option order.
 * @returns The variant, or null when none has them all.
 */
export function findSelectedVariant<V extends SelectableVariant>(
  variants: readonly V[],
  selected: readonly (string | undefined)[],
): V | null {
  return (
    variants.find(
      (variant) =>
        variant.optionValues.length === selected.length &&
        variant.optionValues.every((value, index) => value === selected[index]),
    ) ?? null
  );
}

/**
 * Chooses the variant a product page opens on: the one the address names (`variant=<id>`,
 * else `option0=…&option1=…`), else the first that can be bought, else the first.
 *
 * @param variants - The product's variants.
 * @param optionCount - How many options the product has.
 * @param query - The page's query.
 * @returns The variant, or null for a product without variants.
 * @see findSelectedVariant - the match on option values.
 */
export function chooseInitialVariant<V extends SelectableVariant>(
  variants: readonly V[],
  optionCount: number,
  query: URLSearchParams,
): V | null {
  const byId = variants.find((variant) => variant.id === query.get('variant'));
  if (byId) return byId;
  const asked = Array.from(
    { length: optionCount },
    (_, index) => query.get(`option${String(index)}`) ?? undefined,
  );
  const byValues = asked.every((value) => value !== undefined)
    ? findSelectedVariant(variants, asked)
    : null;
  return byValues ?? variants.find((variant) => variant.available) ?? variants[0] ?? null;
}

/**
 * Describes each option's values for the chosen variant: which is selected, and which can
 * still be bought when only that option changes (the others are crossed out, 28/230).
 *
 * @param options - The product's options.
 * @param variants - Its variants.
 * @param selected - The chosen value of each option, in option order.
 * @returns The choices of each option, in order.
 */
export function describeOptionChoices(
  options: readonly SelectableOption[],
  variants: readonly SelectableVariant[],
  selected: readonly (string | undefined)[],
): OptionChoice[][] {
  return options.map((option, optionIndex) =>
    option.values.map(({ value, label }) => {
      const candidate = selected.map((chosen, index) => (index === optionIndex ? value : chosen));
      return {
        value,
        label,
        selected: selected[optionIndex] === value,
        available: findSelectedVariant(variants, candidate)?.available ?? false,
      };
    }),
  );
}
