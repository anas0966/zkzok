/**
 * The product editor's form (Figma 18, 218) as plain data, and the pure conversions between
 * it and the API: amounts typed as decimals in the store currency (minor units on the wire,
 * ADR-0016), weight in kilograms (grams stored), dimensions in centimetres (millimetres
 * stored), and variants generated from the options while keeping the ones already there.
 * @module admin
 */
import { PRODUCT_LIMITS, listVariantCombinations } from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import {
  formatDecimalUnits,
  formatMinorUnits,
  parseDecimalUnits,
  parseMinorUnits,
} from '@zkzok/core/stores/money';
import type { ProductInput, ProductRecord, ProductStatus } from '../products-api.ts';

/** Decimal digits of weight typed in kilograms (stored in grams). */
const WEIGHT_DIGITS = 3;
/** Decimal digits of dimensions typed in centimetres (stored in millimetres). */
const DIMENSION_DIGITS = 1;
/** The largest weight or dimension accepted, in grams or millimetres. */
const MAX_MEASURE = 10_000_000;

/** One option as edited: its name and values; `key` stays the same while editing. */
export interface OptionForm {
  readonly key: string;
  readonly id: string | null;
  readonly name: string;
  readonly values: readonly string[];
}

/** One variant's own fields (with options): its combination, price, SKU and barcode. */
export interface VariantForm {
  readonly key: string;
  readonly id: string | null;
  readonly optionValues: readonly string[];
  readonly price: string;
  readonly sku: string;
  readonly barcode: string;
  /** Its low-stock alert level, as typed. */
  readonly lowStock: string;
}

/** Fields every variant shares (the pricing, inventory and shipping cards). */
export interface SharedVariantForm {
  /** The price of a product without options, and of new variants. */
  readonly price: string;
  readonly compareAt: string;
  readonly cost: string;
  readonly taxable: boolean;
  /** SKU and barcode of a product without options. */
  readonly sku: string;
  readonly barcode: string;
  readonly trackQuantity: boolean;
  readonly continueSelling: boolean;
  /** The low-stock alert level of a product without options, and of new variants. */
  readonly lowStock: string;
  readonly physical: boolean;
  readonly weightKg: string;
  readonly lengthCm: string;
  readonly widthCm: string;
  readonly heightCm: string;
  readonly hsCode: string;
  readonly originCountry: string;
}

/** The whole editor. */
export interface ProductForm {
  readonly title: string;
  readonly descriptionHtml: string;
  /** Empty while the handle follows the title (new products). */
  readonly handle: string;
  readonly status: ProductStatus;
  readonly schedule: boolean;
  /** `YYYY-MM-DDTHH:mm`, as a `datetime-local` input gives it (local time). */
  readonly publishAt: string;
  readonly productType: string;
  readonly vendor: string;
  readonly tags: readonly string[];
  readonly seoTitle: string;
  readonly seoDescription: string;
  readonly shared: SharedVariantForm;
  /** The id of the single variant of a product without options. */
  readonly singleVariantId: string | null;
  readonly options: readonly OptionForm[];
  readonly variants: readonly VariantForm[];
}

/** A field of the form that can be wrong, with the message key that explains it. */
export type ProductFormErrors = Readonly<Record<string, ProductFormError>>;

/** Why a field is refused (each has a message in the admin catalog). */
export type ProductFormError =
  | 'required'
  | 'amount'
  | 'compareAt'
  | 'measure'
  | 'tooLong'
  | 'optionName'
  | 'optionValues'
  | 'duplicateOption'
  | 'tooManyVariants'
  | 'skuTaken'
  | 'handleTaken'
  | 'invalid';

let nextKey = 0;

/**
 * Makes a key for a row created while editing (React lists need a stable one).
 *
 * @returns A key unique in this page.
 */
export function createFormKey(): string {
  nextKey += 1;
  return `new-${String(nextKey)}`;
}

/** Shared fields of a new product (Figma defaults: taxed, tracked, physical). */
const EMPTY_SHARED: SharedVariantForm = {
  price: '',
  compareAt: '',
  cost: '',
  taxable: true,
  sku: '',
  barcode: '',
  trackQuantity: true,
  continueSelling: false,
  lowStock: '5',
  physical: true,
  weightKg: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  hsCode: '',
  originCountry: '',
};

/**
 * The form of a new product: a draft with one variant and nothing typed.
 *
 * @returns The empty form.
 */
export function createEmptyProductForm(): ProductForm {
  return {
    title: '',
    descriptionHtml: '',
    handle: '',
    status: 'draft',
    schedule: false,
    publishAt: '',
    productType: '',
    vendor: '',
    tags: [],
    seoTitle: '',
    seoDescription: '',
    shared: EMPTY_SHARED,
    singleVariantId: null,
    options: [],
    variants: [],
  };
}

/**
 * Writes an amount for an input, or an empty one.
 *
 * @param minor - The amount in minor units, if any.
 * @param currency - The currency (the store's, or a market's).
 * @returns Decimal text.
 */
export function formatOptionalAmount(minor: number | null, currency: StoreCurrency): string {
  return minor === null ? '' : formatMinorUnits(minor, currency);
}

/**
 * Writes a measure for an input (kilograms or centimetres), or an empty one.
 *
 * @param value - Grams or millimetres, if any.
 * @param digits - Decimal digits of the typed unit.
 * @returns Decimal text without trailing zeros.
 */
function formatOptionalMeasure(value: number | null, digits: number): string {
  if (value === null) return '';
  return formatDecimalUnits(value, digits).replace(/\.?0+$/u, '');
}

/**
 * Writes a moment for a `datetime-local` input, in the browser's time zone.
 *
 * @param iso - The moment (ISO 8601).
 * @returns `YYYY-MM-DDTHH:mm`.
 */
export function formatLocalDateTime(iso: string): string {
  const date = new Date(iso);
  const formatTwoDigits = (value: number) => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${formatTwoDigits(date.getMonth() + 1)}-${formatTwoDigits(date.getDate())}T${formatTwoDigits(date.getHours())}:${formatTwoDigits(date.getMinutes())}`;
}

/**
 * Turns a saved product into the editor's form.
 *
 * @param product - The product as the API sends it.
 * @param currency - The store currency.
 * @returns The form.
 */
export function convertProductToForm(product: ProductRecord, currency: StoreCurrency): ProductForm {
  const [first] = product.variants;
  const shared: SharedVariantForm = first
    ? {
        price: formatMinorUnits(first.priceMinor, currency),
        compareAt: formatOptionalAmount(first.compareAtPriceMinor, currency),
        cost: formatOptionalAmount(first.costMinor, currency),
        taxable: first.taxable,
        sku: first.sku ?? '',
        barcode: first.barcode ?? '',
        trackQuantity: first.trackQuantity,
        continueSelling: first.continueSellingWhenOutOfStock,
        lowStock: String(first.lowStockThreshold),
        physical: first.requiresShipping,
        weightKg: formatOptionalMeasure(first.weightGrams, WEIGHT_DIGITS),
        lengthCm: formatOptionalMeasure(first.lengthMm, DIMENSION_DIGITS),
        widthCm: formatOptionalMeasure(first.widthMm, DIMENSION_DIGITS),
        heightCm: formatOptionalMeasure(first.heightMm, DIMENSION_DIGITS),
        hsCode: first.hsCode ?? '',
        originCountry: first.originCountry ?? '',
      }
    : EMPTY_SHARED;
  const hasOptions = product.options.length > 0;
  return {
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    handle: product.handle,
    status: product.status,
    schedule: product.publishAt !== null,
    publishAt: product.publishAt ? formatLocalDateTime(product.publishAt) : '',
    productType: product.productType ?? '',
    vendor: product.vendor ?? '',
    tags: product.tags,
    seoTitle: product.seoTitle ?? '',
    seoDescription: product.seoDescription ?? '',
    shared,
    singleVariantId: hasOptions ? null : (first?.id ?? null),
    options: product.options.map((option) => ({
      key: option.id,
      id: option.id,
      name: option.name,
      values: option.values,
    })),
    variants: hasOptions
      ? product.variants.map((variant) => ({
          key: variant.id,
          id: variant.id,
          optionValues: variant.optionValues,
          price: formatMinorUnits(variant.priceMinor, currency),
          sku: variant.sku ?? '',
          barcode: variant.barcode ?? '',
          lowStock: String(variant.lowStockThreshold),
        }))
      : [],
  };
}

/**
 * Regenerates the variants after the options changed: every combination of the option
 * values, keeping the variants (ids, prices, SKUs) whose combination still exists, and
 * giving new ones the shared price.
 *
 * @param form - The form with its new options.
 * @returns The form with matching variants.
 * @see listVariantCombinations - the combinations.
 */
export function syncVariantsWithOptions(form: ProductForm): ProductForm {
  const options = form.options.filter((option) => option.values.length > 0);
  if (options.length === 0) return { ...form, variants: [] };
  const existing = new Map(
    form.variants.map((variant) => [variant.optionValues.join('\u0000'), variant]),
  );
  const variants = listVariantCombinations(options).map(
    (optionValues): VariantForm =>
      existing.get(optionValues.join('\u0000')) ?? {
        key: createFormKey(),
        id: null,
        optionValues,
        price: form.shared.price,
        sku: '',
        barcode: '',
        lowStock: form.shared.lowStock,
      },
  );
  return { ...form, variants };
}

/**
 * Reads a low-stock alert level as typed: a whole number from 0.
 *
 * @param text - The level as typed.
 * @returns The level, or `null` when it is not one.
 */
export function parseLowStockThreshold(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,8}$/u.test(value)) return null;
  const level = Number(value);
  return level <= PRODUCT_LIMITS.lowStockThreshold ? level : null;
}

/**
 * Profit and margin of a price and cost (screen 18 "Profit", "Margin").
 *
 * @param priceMinor - The price, in minor units.
 * @param costMinor - The cost per item, in minor units.
 * @returns Profit in minor units and margin as a whole percentage, or `null` without both.
 */
export function calculateProfit(
  priceMinor: number | null,
  costMinor: number | null,
): { readonly profitMinor: number; readonly marginPercent: number } | null {
  if (priceMinor === null || costMinor === null || priceMinor === 0) return null;
  const profitMinor = priceMinor - costMinor;
  return { profitMinor, marginPercent: Math.round((profitMinor / priceMinor) * 100) };
}

/**
 * Reads an optional amount: empty means none.
 *
 * @param text - As typed.
 * @param currency - The currency (the store's, or a market's).
 * @returns The minor units, `null` when empty, or `undefined` when invalid.
 */
export function parseOptionalAmount(
  text: string,
  currency: StoreCurrency,
): number | null | undefined {
  if (text.trim() === '') return null;
  return parseMinorUnits(text, currency) ?? undefined;
}

/**
 * Reads an optional measure: empty means none.
 *
 * @param text - As typed (kilograms or centimetres).
 * @param digits - Decimal digits of the typed unit.
 * @returns Grams or millimetres, `null` when empty, or `undefined` when invalid.
 */
function parseOptionalMeasure(text: string, digits: number): number | null | undefined {
  if (text.trim() === '') return null;
  return parseDecimalUnits(text, digits, MAX_MEASURE) ?? undefined;
}

/**
 * Reads a `datetime-local` value as a moment.
 *
 * @param value - `YYYY-MM-DDTHH:mm`, in the browser's time zone.
 * @returns ISO 8601, or `null` when empty or invalid.
 */
export function parseLocalDateTime(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Checks the form and turns it into what the API saves. Problems are named by field, as
 * the server names them (`variants.2.sku`), so both show the same way.
 *
 * @param form - The form.
 * @param currency - The store currency.
 * @returns The input, or the problems by field.
 */
export function convertFormToInput(
  form: ProductForm,
  currency: StoreCurrency,
): { readonly input: ProductInput } | { readonly errors: ProductFormErrors } {
  const errors: Record<string, ProductFormError> = {};
  if (form.title.trim() === '') errors['title'] = 'required';
  else if (form.title.trim().length > PRODUCT_LIMITS.titleLength) errors['title'] = 'tooLong';
  if (form.seoTitle.length > PRODUCT_LIMITS.seoTitleLength) errors['seoTitle'] = 'tooLong';
  if (form.seoDescription.length > PRODUCT_LIMITS.seoDescriptionLength) {
    errors['seoDescription'] = 'tooLong';
  }
  const shared = form.shared;
  const sharedPrice = parseMinorUnits(shared.price, currency);
  const compareAt = parseOptionalAmount(shared.compareAt, currency);
  const cost = parseOptionalAmount(shared.cost, currency);
  if (compareAt === undefined) errors['compareAt'] = 'amount';
  if (cost === undefined) errors['cost'] = 'amount';
  const measures = {
    weightGrams: parseOptionalMeasure(shared.weightKg, WEIGHT_DIGITS),
    lengthMm: parseOptionalMeasure(shared.lengthCm, DIMENSION_DIGITS),
    widthMm: parseOptionalMeasure(shared.widthCm, DIMENSION_DIGITS),
    heightMm: parseOptionalMeasure(shared.heightCm, DIMENSION_DIGITS),
  };
  for (const [field, value] of Object.entries(measures)) {
    if (value === undefined) errors[field] = 'measure';
  }
  const options = form.options.filter((option) => option.name.trim() || option.values.length);
  const names = options.map((option) => option.name.trim().toLocaleLowerCase());
  options.forEach((option, index) => {
    if (!option.name.trim()) errors[`options.${String(index)}.name`] = 'optionName';
    else if (names.indexOf(names[index] ?? '') !== index) {
      errors[`options.${String(index)}.name`] = 'duplicateOption';
    }
    if (option.values.length === 0) errors[`options.${String(index)}.values`] = 'optionValues';
  });
  const common = {
    compareAtPriceMinor: compareAt ?? null,
    costMinor: cost ?? null,
    taxable: shared.taxable,
    trackQuantity: shared.trackQuantity,
    continueSellingWhenOutOfStock: shared.continueSelling,
    requiresShipping: shared.physical,
    weightGrams: shared.physical ? (measures.weightGrams ?? null) : null,
    lengthMm: shared.physical ? (measures.lengthMm ?? null) : null,
    widthMm: shared.physical ? (measures.widthMm ?? null) : null,
    heightMm: shared.physical ? (measures.heightMm ?? null) : null,
    hsCode: shared.hsCode.trim() || null,
    originCountry: shared.originCountry || null,
  };
  let variants: ProductInput['variants'];
  if (options.length === 0) {
    if (sharedPrice === null) errors['price'] = 'amount';
    else if (compareAt !== null && compareAt !== undefined && compareAt <= sharedPrice) {
      errors['compareAt'] = 'compareAt';
    }
    const lowStock = parseLowStockThreshold(shared.lowStock);
    if (lowStock === null) errors['lowStockThreshold'] = 'invalid';
    variants = [
      {
        ...common,
        ...(form.singleVariantId ? { id: form.singleVariantId } : {}),
        optionValues: [],
        priceMinor: sharedPrice ?? 0,
        sku: shared.sku.trim() || null,
        barcode: shared.barcode.trim() || null,
        lowStockThreshold: lowStock ?? 0,
      },
    ];
  } else {
    if (form.variants.length > PRODUCT_LIMITS.variants) errors['variants'] = 'tooManyVariants';
    variants = form.variants.map((variant, index) => {
      const price = parseMinorUnits(variant.price, currency);
      if (price === null) errors[`variants.${String(index)}.priceMinor`] = 'amount';
      else if (compareAt !== null && compareAt !== undefined && compareAt <= price) {
        errors['compareAt'] = 'compareAt';
      }
      const lowStock = parseLowStockThreshold(variant.lowStock);
      if (lowStock === null) errors[`variants.${String(index)}.lowStockThreshold`] = 'invalid';
      return {
        ...common,
        ...(variant.id ? { id: variant.id } : {}),
        optionValues: [...variant.optionValues],
        priceMinor: price ?? 0,
        sku: variant.sku.trim() || null,
        barcode: variant.barcode.trim() || null,
        lowStockThreshold: lowStock ?? 0,
      };
    });
  }
  if (Object.keys(errors).length > 0) return { errors };
  return {
    input: {
      title: form.title.trim(),
      descriptionHtml: form.descriptionHtml,
      ...(form.handle.trim() ? { handle: form.handle.trim() } : {}),
      status: form.status,
      publishAt: form.schedule ? parseLocalDateTime(form.publishAt) : null,
      productType: form.productType.trim() || null,
      vendor: form.vendor.trim() || null,
      tags: [...form.tags],
      seoTitle: form.seoTitle.trim() || null,
      seoDescription: form.seoDescription.trim() || null,
      options: options.map((option) => ({
        ...(option.id ? { id: option.id } : {}),
        name: option.name.trim(),
        values: [...option.values],
      })),
      variants,
    },
  };
}

/**
 * Finds which form field a server refusal names, so it shows where the server would. With
 * options, the server's single-variant fields map to the shared cards.
 *
 * @param field - The server's field, e.g. `variants.0.sku` or `handle`.
 * @param hasOptions - Whether the product has options.
 * @returns The form field.
 */
export function findFormField(field: string, hasOptions: boolean): string {
  const variant = /^variants\.(\d+)\.(\w+)$/u.exec(field);
  if (!variant) return field;
  const [, index, name] = variant;
  if (hasOptions && (name === 'priceMinor' || name === 'sku' || name === 'barcode')) {
    return `variants.${index ?? '0'}.${name}`;
  }
  const sharedNames: Readonly<Record<string, string>> = {
    priceMinor: 'price',
    compareAtPriceMinor: 'compareAt',
    costMinor: 'cost',
  };
  return sharedNames[name ?? ''] ?? name ?? field;
}
