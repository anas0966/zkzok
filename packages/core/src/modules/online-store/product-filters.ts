/**
 * The collection filters a shopper sends (P3-05b) and the counts shown beside them: reads the
 * `filter.*` parameters of a request, turns the typed price into the market currency's minor
 * units, and describes the catalog's counts for the theme in the shopper's language. No
 * database here: the storefront Worker uses the same rules (`@zkzok/core/online-store/filters`)
 * to drop a malformed filter before asking.
 * @module online-store
 */
import type { OptionNameTranslations, ProductFacets, ProductFilters } from '../catalog/index.ts';
import { formatMinorUnits, parseMinorUnits } from '../stores/money.ts';
import type { StoreCurrency } from '../stores/index.ts';
import { OnlineStoreError } from './errors.ts';
import type { StorefrontMoney } from './rules.ts';

/** The parameters' prefix: `filter.type`, `filter.option.المقاس`… */
const FILTER_PREFIX = 'filter.';

/** An option filter's prefix, followed by the option's name. */
const OPTION_PREFIX = 'filter.option.';

/** What a request may send. */
const FILTER_LIMITS = { values: 20, valueLength: 100, options: 5, price: 20 } as const;

/** Filters as the shopper sent them (the price still as typed). */
export interface ShopperFilters {
  readonly availability: readonly ('in' | 'out')[];
  readonly productTypes: readonly string[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly price: { readonly min: string | null; readonly max: string | null };
}

/**
 * Reads a parameter's values: one or repeated, trimmed, without empty ones, within limits.
 *
 * @param key - The parameter (named in a refusal).
 * @param value - Its value(s).
 * @returns The values.
 * @throws OnlineStoreError `VALIDATION` naming the parameter.
 */
function readFilterValues(key: string, value: unknown): string[] {
  const list = (Array.isArray(value) ? value : [value]) as unknown[];
  const values = list.map((entry) => (typeof entry === 'string' ? entry.trim() : null));
  if (
    values.some((entry) => entry === null || entry.length > FILTER_LIMITS.valueLength) ||
    values.length > FILTER_LIMITS.values
  ) {
    throw new OnlineStoreError('VALIDATION', key);
  }
  return [...new Set(values.filter((entry): entry is string => Boolean(entry)))];
}

/**
 * Reads the `filter.*` parameters of a request: availability (`in`, `out`), price bounds as
 * typed, product types, and option values by option name. Other parameters are left alone.
 *
 * @param request - The request's parameters.
 * @returns The filters.
 * @throws OnlineStoreError `VALIDATION` naming an unknown or malformed filter parameter.
 * @see convertShopperFilters - the price in minor units.
 */
export function readProductFilters(request: Readonly<Record<string, unknown>>): ShopperFilters {
  const availability: ('in' | 'out')[] = [];
  const productTypes: string[] = [];
  const options: { name: string; values: string[] }[] = [];
  const price: { min: string | null; max: string | null } = { min: null, max: null };
  for (const [key, value] of Object.entries(request)) {
    if (!key.startsWith(FILTER_PREFIX) || value === undefined) continue;
    const values = readFilterValues(key, value);
    if (key === 'filter.availability') {
      if (values.some((entry) => entry !== 'in' && entry !== 'out')) {
        throw new OnlineStoreError('VALIDATION', key);
      }
      availability.push(...(values as ('in' | 'out')[]));
    } else if (key === 'filter.type') {
      productTypes.push(...values);
    } else if (key === 'filter.price.min' || key === 'filter.price.max') {
      const [typed = null] = values;
      if (values.length > 1 || (typed && typed.length > FILTER_LIMITS.price)) {
        throw new OnlineStoreError('VALIDATION', key);
      }
      price[key === 'filter.price.min' ? 'min' : 'max'] = typed;
    } else if (key.startsWith(OPTION_PREFIX)) {
      const name = key.slice(OPTION_PREFIX.length).trim();
      if (!name || name.length > FILTER_LIMITS.valueLength) {
        throw new OnlineStoreError('VALIDATION', key);
      }
      if (values.length > 0) options.push({ name, values });
      if (options.length > FILTER_LIMITS.options) throw new OnlineStoreError('VALIDATION', key);
    } else {
      throw new OnlineStoreError('VALIDATION', key);
    }
  }
  return { availability, productTypes, options, price };
}

/**
 * Turns a shopper's filters into the catalog's: one availability, or none when both or
 * neither is chosen; the price in the market currency's minor units.
 *
 * @param filters - The shopper's filters.
 * @param currency - The market's currency.
 * @returns The catalog's filters.
 * @throws OnlineStoreError `VALIDATION` naming a price that is not an amount of the
 *   currency, or a lowest price above the highest.
 * @see parseMinorUnits - the typed amount.
 */
export function convertShopperFilters(
  filters: ShopperFilters,
  currency: StoreCurrency,
): ProductFilters {
  const readPrice = (typed: string | null, key: string) => {
    if (typed === null) return undefined;
    const minor = parseMinorUnits(typed, currency);
    if (minor === null) throw new OnlineStoreError('VALIDATION', key);
    return minor;
  };
  const minMinor = readPrice(filters.price.min, 'filter.price.min');
  const maxMinor = readPrice(filters.price.max, 'filter.price.max');
  if (minMinor !== undefined && maxMinor !== undefined && minMinor > maxMinor) {
    throw new OnlineStoreError('VALIDATION', 'filter.price.min');
  }
  const [availability] = new Set(filters.availability);
  return {
    ...(new Set(filters.availability).size === 1 && availability ? { availability } : {}),
    ...(minMinor !== undefined || maxMinor !== undefined
      ? {
          price: {
            ...(minMinor === undefined ? {} : { minMinor }),
            ...(maxMinor === undefined ? {} : { maxMinor }),
          },
        }
      : {}),
    ...(filters.productTypes.length > 0 ? { productTypes: filters.productTypes } : {}),
    ...(filters.options.length > 0 ? { options: filters.options } : {}),
  };
}

/** A filter value as the theme shows it. */
export interface StorefrontFacetValue {
  readonly value: string;
  /** In the shopper's language when a product translates it. */
  readonly label: string;
  readonly count: number;
  readonly selected: boolean;
}

/** The filters as the theme shows them, with their counts. */
export interface StorefrontFacets {
  readonly availability: readonly StorefrontFacetValue[];
  /** The price filter, with the list's lowest and highest shown price. */
  readonly price: {
    readonly currency: StoreCurrency;
    readonly min: StorefrontMoney | null;
    readonly max: StorefrontMoney | null;
    /** The bounds as plain decimals for the inputs' placeholders ('' without a bound). */
    readonly minText: string;
    readonly maxText: string;
    /** The bounds chosen, as typed ('' when none). */
    readonly chosenMin: string;
    readonly chosenMax: string;
  } | null;
  readonly productTypes: readonly StorefrontFacetValue[];
  readonly options: readonly {
    readonly name: string;
    readonly label: string;
    readonly values: readonly StorefrontFacetValue[];
  }[];
  /** How many values are chosen in all (the phone's "Filters · 2"). */
  readonly activeCount: number;
}

/**
 * Lists a group's values with their counts and which are chosen; a chosen value the list no
 * longer has stays, counted 0, so it can be removed.
 *
 * @param counted - The values counted.
 * @param chosen - The values chosen.
 * @param translate - The value's label in the shopper's language.
 * @returns The values.
 */
function describeFacetValues(
  counted: readonly { readonly value: string; readonly count: number }[],
  chosen: readonly string[],
  translate: (value: string) => string = (value) => value,
): StorefrontFacetValue[] {
  const values = counted.map(({ value, count }) => ({
    value,
    label: translate(value),
    count,
    selected: chosen.includes(value),
  }));
  for (const value of chosen) {
    if (!counted.some((entry) => entry.value === value)) {
      values.push({ value, label: translate(value), count: 0, selected: true });
    }
  }
  return values;
}

/**
 * Describes the catalog's counts for the theme: labels in the shopper's language (from the
 * products' translations, else the store's), chosen values, and the price bounds as money.
 *
 * @param facets - The catalog's counts.
 * @param filters - The shopper's filters.
 * @param translations - Option names and values in the shopper's language.
 * @param currency - The market's currency.
 * @returns The filters to show.
 */
export function describeProductFacets(
  facets: ProductFacets,
  filters: ShopperFilters,
  translations: OptionNameTranslations,
  currency: StoreCurrency,
): StorefrontFacets {
  const chosenOptions = new Map(filters.options.map((option) => [option.name, option.values]));
  const names = [
    ...facets.options.map((option) => option.name),
    ...filters.options.map((option) => option.name),
  ].filter((name, index, all) => all.indexOf(name) === index);
  const options = names.map((name) => {
    const translation = translations.get(name);
    return {
      name,
      label: translation?.name ?? name,
      values: describeFacetValues(
        facets.options.find((option) => option.name === name)?.values ?? [],
        chosenOptions.get(name) ?? [],
        (value) => translation?.values[value] ?? value,
      ),
    };
  });
  const chosenMin = filters.price.min ?? '';
  const chosenMax = filters.price.max ?? '';
  const toMoney = (amountMinor: number): StorefrontMoney => ({ amountMinor, currency });
  return {
    availability: describeFacetValues(
      [
        { value: 'in', count: facets.availability.in },
        { value: 'out', count: facets.availability.out },
      ],
      filters.availability,
    ),
    price:
      facets.price || chosenMin || chosenMax
        ? {
            currency,
            min: facets.price ? toMoney(facets.price.minMinor) : null,
            max: facets.price ? toMoney(facets.price.maxMinor) : null,
            minText: facets.price ? formatMinorUnits(facets.price.minMinor, currency) : '',
            maxText: facets.price ? formatMinorUnits(facets.price.maxMinor, currency) : '',
            chosenMin,
            chosenMax,
          }
        : null,
    productTypes: describeFacetValues(facets.productTypes, filters.productTypes),
    options,
    activeCount:
      new Set(filters.availability).size +
      filters.productTypes.length +
      filters.options.reduce((sum, option) => sum + option.values.length, 0) +
      (chosenMin ? 1 : 0) +
      (chosenMax ? 1 : 0),
  };
}
