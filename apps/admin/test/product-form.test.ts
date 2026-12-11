// The product editor's form (docs/tasks/P2-04-products-screens.md): conversions between the
// API and what the merchant types, generated variants, profit and margin, and refusals by field.
import { describe, expect, it } from 'vitest';
import {
  parseLowStockThreshold,
  calculateProfit,
  convertFormToInput,
  convertProductToForm,
  createEmptyProductForm,
  findFormField,
  syncVariantsWithOptions,
  type ProductForm,
} from '../src/product-editor/form.ts';
import type { ProductRecord } from '../src/products-api.ts';

// A saved shirt in two sizes, as the API sends it (JOD: 3 decimals).
const SAVED: ProductRecord = {
  id: 'p1',
  title: 'Linen Shirt',
  descriptionHtml: '<p>Soft</p>',
  handle: 'linen-shirt',
  status: 'active',
  publishAt: null,
  productType: 'Shirts',
  vendor: null,
  tags: ['linen'],
  seoTitle: null,
  seoDescription: null,
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  options: [{ id: 'o1', name: 'Size', values: ['M', 'L'] }],
  variants: ['M', 'L'].map((size, index) => ({
    id: `v${String(index)}`,
    optionValues: [size],
    sku: `LS-${size}`,
    barcode: null,
    priceMinor: 25_000 + index * 1_000,
    compareAtPriceMinor: 30_000,
    costMinor: 9_500,
    taxable: true,
    trackQuantity: true,
    continueSellingWhenOutOfStock: false,
    lowStockThreshold: 5 + index,
    requiresShipping: true,
    weightGrams: 350,
    lengthMm: 300,
    widthMm: 255,
    heightMm: 30,
    hsCode: '6205.20',
    originCountry: 'PT',
  })),
  media: [],
  translations: [],
  marketPrices: [],
};

// Reads the input of a valid form, failing the test otherwise.
function readInput(form: ProductForm) {
  const result = convertFormToInput(form, 'JOD');
  if (!('input' in result)) throw new Error(JSON.stringify(result.errors));
  return result.input;
}

describe('the product form', () => {
  it('shows saved amounts and measures in the units the merchant types', () => {
    const form = convertProductToForm(SAVED, 'JOD');
    expect(form.shared).toMatchObject({
      price: '25.000',
      compareAt: '30.000',
      cost: '9.500',
      weightKg: '0.35',
      lengthCm: '30',
      widthCm: '25.5',
      heightCm: '3',
      originCountry: 'PT',
    });
    expect(form.variants.map((variant) => [variant.id, variant.price, variant.sku])).toEqual([
      ['v0', '25.000', 'LS-M'],
      ['v1', '26.000', 'LS-L'],
    ]);
  });

  it('saves back exactly what was loaded, keeping variant and option ids', () => {
    const input = readInput(convertProductToForm(SAVED, 'JOD'));
    expect(input.options).toEqual([{ id: 'o1', name: 'Size', values: ['M', 'L'] }]);
    expect(input.variants).toEqual(
      SAVED.variants.map(({ continueSellingWhenOutOfStock, requiresShipping, ...variant }) => ({
        ...variant,
        continueSellingWhenOutOfStock,
        requiresShipping,
      })),
    );
  });

  it('reads Arabic digits, and drops shipping measures of a digital product', () => {
    const form = createEmptyProductForm();
    const input = readInput({
      ...form,
      title: ' قميص ',
      shared: { ...form.shared, price: '١٢٫٥', weightKg: '1.2', physical: false },
    });
    expect(input.title).toBe('قميص');
    expect(input.variants).toEqual([
      expect.objectContaining({
        optionValues: [],
        priceMinor: 12_500,
        weightGrams: null,
        requiresShipping: false,
      }),
    ]);
  });

  it('names the fields at fault, as the server would', () => {
    const form = createEmptyProductForm();
    const result = convertFormToInput(
      {
        ...form,
        seoTitle: 'x'.repeat(71),
        shared: { ...form.shared, price: '10', compareAt: '9', cost: 'abc', weightKg: '1.2345' },
      },
      'JOD',
    );
    expect(result).toEqual({
      errors: {
        title: 'required',
        seoTitle: 'tooLong',
        cost: 'amount',
        weightGrams: 'measure',
        compareAt: 'compareAt',
      },
    });
    const withOptions = convertFormToInput(
      {
        ...convertProductToForm(SAVED, 'JOD'),
        options: [
          { key: 'a', id: null, name: 'Size', values: ['M'] },
          { key: 'b', id: null, name: 'size', values: [] },
        ],
      },
      'JOD',
    );
    expect(withOptions).toMatchObject({
      errors: { 'options.1.name': 'duplicateOption', 'options.1.values': 'optionValues' },
    });
  });

  it('generates variants from the options, keeping existing ones and pricing new ones', () => {
    const loaded = convertProductToForm(SAVED, 'JOD');
    const synced = syncVariantsWithOptions({
      ...loaded,
      options: [
        { key: 'o1', id: 'o1', name: 'Size', values: ['M', 'L'] },
        { key: 'c', id: null, name: 'Color', values: ['Blue'] },
      ],
    });
    expect(synced.variants.map((variant) => variant.optionValues)).toEqual([
      ['M', 'Blue'],
      ['L', 'Blue'],
    ]);
    expect(
      synced.variants.every((variant) => variant.id === null && variant.price === '25.000'),
    ).toBe(true);
    const back = syncVariantsWithOptions({ ...synced, options: loaded.options });
    expect(back.variants.map((variant) => variant.optionValues)).toEqual([['M'], ['L']]);
    expect(syncVariantsWithOptions({ ...loaded, options: [] }).variants).toEqual([]);
  });

  it('calculates profit and margin', () => {
    expect(calculateProfit(49_00, 18_50)).toEqual({ profitMinor: 30_50, marginPercent: 62 });
    expect(calculateProfit(49_00, null)).toBeNull();
    expect(calculateProfit(0, 10)).toBeNull();
  });

  it('places server refusals on the right field', () => {
    expect(findFormField('variants.1.sku', true)).toBe('variants.1.sku');
    expect(findFormField('variants.0.sku', false)).toBe('sku');
    expect(findFormField('variants.0.priceMinor', false)).toBe('price');
    expect(findFormField('variants.0.compareAtPriceMinor', true)).toBe('compareAt');
    expect(findFormField('handle', false)).toBe('handle');
  });
});

describe('the low-stock alert level', () => {
  it('reads whole numbers from 0, and nothing else', () => {
    expect(parseLowStockThreshold('0')).toBe(0);
    expect(parseLowStockThreshold(' 12 ')).toBe(12);
    for (const typed of ['', '-1', '2.5', 'five', '99999999']) {
      expect(parseLowStockThreshold(typed)).toBeNull();
    }
  });
});
