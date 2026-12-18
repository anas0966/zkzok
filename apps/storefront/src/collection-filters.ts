/**
 * A collection page's filters in the Worker (P3-05b): reads the shopper's `filter.*`
 * parameters, dropping any the platform would refuse (with the platform's own rules, so a
 * mistyped price never turns the page into an error), and describes the chosen filters as
 * chips, each with the address that removes it.
 * @module storefront
 */
import type { StorefrontFacets } from '@zkzok/core/online-store';
import { convertShopperFilters, readProductFilters } from '@zkzok/core/online-store/filters';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';

/** The parameters' prefix. */
const FILTER_PREFIX = 'filter.';

/** The most filter parameters read from an address. */
const MAX_FILTER_PARAMS = 60;

/** The longest parameter name kept (an option's name is part of it). */
const MAX_FILTER_KEY = 120;

/**
 * Groups parameter pairs by name, as the platform reads them (a repeated name is a list).
 *
 * @param pairs - The pairs.
 * @returns The values by name.
 */
function groupFilterParams(pairs: readonly (readonly [string, string])[]) {
  const grouped: Record<string, string[]> = {};
  for (const [key, value] of pairs) (grouped[key] ??= []).push(value);
  return grouped;
}

/**
 * Reads the shopper's filters from a collection address, keeping only those the platform
 * accepts: a refused parameter (an unknown name, a price that is not an amount of the
 * market's currency…) is dropped and the rest read again.
 *
 * @param url - The page's address.
 * @param currency - The market's currency.
 * @returns The kept parameters, as pairs in their order.
 * @see readProductFilters - the platform's reading.
 * @see convertShopperFilters - the price.
 */
export function readStorefrontFilters(
  url: URL,
  currency: StoreCurrency,
): readonly (readonly [string, string])[] {
  let pairs = [...url.searchParams]
    // An empty field (a price left blank) is no filter.
    .filter(
      ([key, value]) =>
        key.startsWith(FILTER_PREFIX) && key.length <= MAX_FILTER_KEY && value.trim() !== '',
    )
    .slice(0, MAX_FILTER_PARAMS);
  for (;;) {
    try {
      convertShopperFilters(readProductFilters(groupFilterParams(pairs)), currency);
      return pairs;
    } catch (error) {
      const field = (error as { field?: unknown }).field;
      if (typeof field !== 'string' || !pairs.some(([key]) => key === field)) return [];
      pairs = pairs.filter(([key]) => key !== field);
    }
  }
}

/** A chosen filter, shown as a chip that removes it. */
interface FilterChip {
  readonly label: string;
  readonly removeUrl: string;
}

/** What the collection template shows of the filters. */
export interface CollectionFilterView {
  /** The form's address: the collection's own path. */
  readonly action: string;
  /** The order chosen, kept by the form ('' for the collection's own). */
  readonly sort: string;
  readonly chips: readonly FilterChip[];
  readonly clearUrl: string;
}

/**
 * Builds an address of the page without some parameters, back on its first page.
 *
 * @param url - The page's address.
 * @param keep - Which parameter pairs stay.
 * @returns The path and query.
 */
function buildPageAddress(url: URL, keep: (key: string, value: string) => boolean): string {
  const query = new URLSearchParams(
    [...url.searchParams].filter(([key, value]) => key !== 'page' && keep(key, value)),
  );
  const text = query.toString();
  return `${url.pathname}${text ? `?${text}` : ''}`;
}

/**
 * Describes the chosen filters for the collection template: a chip for each, labelled in the
 * shopper's language, with the address that removes it; the address that clears them all.
 *
 * @param url - The page's address (its kept filters only).
 * @param facets - The platform's filters, with their labels.
 * @param sort - The order chosen ('' for the collection's own).
 * @param translate - The theme's texts in the page's language.
 * @returns The view.
 */
export function describeCollectionFilters(
  url: URL,
  facets: StorefrontFacets,
  sort: string,
  translate: (key: string, values?: Readonly<Record<string, string>>) => string,
): CollectionFilterView {
  const describeFilterLabel = (key: string, value: string): string => {
    if (key === 'filter.availability') {
      return translate(value === 'in' ? 'filters.in_stock' : 'filters.out_of_stock');
    }
    if (key === 'filter.price.min') return translate('filters.price_from', { amount: value });
    if (key === 'filter.price.max') return translate('filters.price_to', { amount: value });
    if (key === 'filter.type') return value;
    const option = facets.options.find((entry) => `filter.option.${entry.name}` === key);
    const label = option?.values.find((entry) => entry.value === value)?.label ?? value;
    return `${option?.label ?? key.slice('filter.option.'.length)}: ${label}`;
  };
  const chips = [...url.searchParams]
    .filter(([key]) => key.startsWith(FILTER_PREFIX))
    .map(([key, value]) => ({
      label: describeFilterLabel(key, value),
      removeUrl: buildPageAddress(
        url,
        (other, otherValue) => other !== key || otherValue !== value,
      ),
    }));
  return {
    action: url.pathname,
    sort,
    chips,
    clearUrl: buildPageAddress(url, (key) => !key.startsWith(FILTER_PREFIX)),
  };
}
