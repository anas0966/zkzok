// Reading the shopper's collection filters and describing their counts
// (docs/tasks/P3-05b-collection-filters.md); no database.
import { describe, expect, it } from 'vitest';
import {
  convertShopperFilters,
  describeProductFacets,
  readProductFilters,
} from '../src/modules/online-store/product-filters.ts';
import { OnlineStoreError } from '../src/modules/online-store/index.ts';

/**
 * Reads filters and returns the field a refusal names.
 *
 * @param request - The parameters.
 * @returns The field, or null when accepted.
 */
function readRefusedField(request: Record<string, unknown>): string | null {
  try {
    convertShopperFilters(readProductFilters(request), 'JOD');
    return null;
  } catch (error) {
    if (error instanceof OnlineStoreError) return error.field ?? '';
    throw error;
  }
}

describe('readProductFilters', () => {
  it('reads availability, price, types and option values, one or repeated', () => {
    const filters = readProductFilters({
      q: 'ignored',
      'filter.availability': 'in',
      'filter.price.min': ' 20 ',
      'filter.type': ['قمصان', ' فساتين ', 'قمصان', ''],
      'filter.option.المقاس': ['M', 'L'],
      'filter.option.اللون': 'أزرق',
    });
    expect(filters).toEqual({
      availability: ['in'],
      productTypes: ['قمصان', 'فساتين'],
      options: [
        { name: 'المقاس', values: ['M', 'L'] },
        { name: 'اللون', values: ['أزرق'] },
      ],
      price: { min: '20', max: null },
    });
    expect(convertShopperFilters(filters, 'JOD')).toEqual({
      availability: 'in',
      price: { minMinor: 20_000 },
      productTypes: ['قمصان', 'فساتين'],
      options: filters.options,
    });
  });

  it('drops availability when both or neither is chosen, and reads Arabic digits', () => {
    const both = readProductFilters({ 'filter.availability': ['in', 'out'] });
    expect(convertShopperFilters(both, 'JOD')).toEqual({});
    const price = readProductFilters({ 'filter.price.max': '١٢٫٥' });
    expect(convertShopperFilters(price, 'SAR')).toEqual({ price: { maxMinor: 1_250 } });
  });

  it('refuses unknown or malformed filters, naming the parameter', () => {
    expect(readRefusedField({ 'filter.colour': 'x' })).toBe('filter.colour');
    expect(readRefusedField({ 'filter.availability': 'soon' })).toBe('filter.availability');
    expect(readRefusedField({ 'filter.type': 'x'.repeat(101) })).toBe('filter.type');
    expect(readRefusedField({ 'filter.type': Array.from({ length: 21 }, String) })).toBe(
      'filter.type',
    );
    expect(readRefusedField({ 'filter.type': { $ne: 1 } })).toBe('filter.type');
    expect(readRefusedField({ 'filter.option.': 'M' })).toBe('filter.option.');
    expect(readRefusedField({ 'filter.price.min': '-1' })).toBe('filter.price.min');
    expect(readRefusedField({ 'filter.price.min': '1.2345' })).toBe('filter.price.min');
    expect(readRefusedField({ 'filter.price.min': ['1', '2'] })).toBe('filter.price.min');
    expect(readRefusedField({ 'filter.price.min': '30', 'filter.price.max': '20' })).toBe(
      'filter.price.min',
    );
    const sixOptions = Object.fromEntries(
      Array.from({ length: 6 }, (_, index) => [`filter.option.o${String(index)}`, 'x']),
    );
    expect(readRefusedField(sixOptions)).toMatch(/^filter\.option\./u);
    expect(readRefusedField({ 'filter.price.min': '20', 'filter.price.max': '20' })).toBeNull();
  });
});

describe('describeProductFacets', () => {
  it('labels values in the shopper’s language, marks the chosen, and keeps chosen values counted 0', () => {
    const filters = readProductFilters({
      'filter.availability': 'in',
      'filter.price.max': '60',
      'filter.option.المقاس': ['M', 'XXL'],
      'filter.option.اللون': 'أزرق',
    });
    const facets = describeProductFacets(
      {
        availability: { in: 2, out: 1 },
        price: { minMinor: 10_000, maxMinor: 52_000 },
        productTypes: [{ value: 'قمصان', count: 1 }],
        options: [
          {
            name: 'المقاس',
            values: [
              { value: 'S', count: 1 },
              { value: 'M', count: 2 },
            ],
          },
        ],
      },
      filters,
      new Map([['المقاس', { name: 'Size', values: { S: 'Small' } }]]),
      'JOD',
    );
    expect(facets).toEqual({
      availability: [
        { value: 'in', label: 'in', count: 2, selected: true },
        { value: 'out', label: 'out', count: 1, selected: false },
      ],
      price: {
        currency: 'JOD',
        min: { amountMinor: 10_000, currency: 'JOD' },
        max: { amountMinor: 52_000, currency: 'JOD' },
        minText: '10.000',
        maxText: '52.000',
        chosenMin: '',
        chosenMax: '60',
      },
      productTypes: [{ value: 'قمصان', label: 'قمصان', count: 1, selected: false }],
      options: [
        {
          name: 'المقاس',
          label: 'Size',
          values: [
            { value: 'S', label: 'Small', count: 1, selected: false },
            { value: 'M', label: 'M', count: 2, selected: true },
            { value: 'XXL', label: 'XXL', count: 0, selected: true },
          ],
        },
        // Chosen, though the list no longer has it: shown so it can be removed.
        {
          name: 'اللون',
          label: 'اللون',
          values: [{ value: 'أزرق', label: 'أزرق', count: 0, selected: true }],
        },
      ],
      activeCount: 5,
    });
  });

  it('has no price filter when nothing has a price in the market’s currency and none is chosen', () => {
    const facets = describeProductFacets(
      { availability: { in: 0, out: 0 }, price: null, productTypes: [], options: [] },
      readProductFilters({}),
      new Map(),
      'SAR',
    );
    expect(facets.price).toBeNull();
    expect(facets.activeCount).toBe(0);
  });
});
