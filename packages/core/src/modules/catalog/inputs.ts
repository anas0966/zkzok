/**
 * The shapes catalog services accept (P2-02), validated with Zod: products with options and
 * variants, list queries, translations and market prices, and collections (P2-06). Descriptions are sanitized here,
 * so no service writes raw HTML.
 * @module catalog
 */
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { MEDIA_LIMITS } from '../media/index.ts';
import {
  MARKET_COUNTRY_CODES,
  MAX_MINOR_AMOUNT,
  STOREFRONT_LANGUAGES,
  type MarketCountry,
} from '../stores/index.ts';
import { CatalogError } from './access.ts';
import { sanitizeRichText } from './rich-text.ts';
import {
  COLLECTION_CONDITION_FIELDS,
  COLLECTION_KINDS,
  COLLECTION_LIMITS,
  COLLECTION_MATCHES,
  COLLECTION_SORT_ORDERS,
  PRODUCT_LIMITS,
  PRODUCT_STATUSES,
  createProductHandle,
  isConditionValueNeeded,
  type CollectionConditionField,
  type CollectionConditionOperator,
} from './rules.ts';

/**
 * A short optional text: trimmed, and empty means none.
 *
 * @param max - Its longest length.
 * @returns The schema, giving the text or `null`.
 */
function createOptionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value?.length ? value : null));
}

/** An amount in minor units (ADR-0016). */
const MINOR_AMOUNT = z.number().int().min(0).max(MAX_MINOR_AMOUNT);

/** A size in grams or millimetres. */
const MEASURE = z
  .number()
  .int()
  .min(0)
  .max(10_000_000)
  .nullish()
  .transform((value) => value ?? null);

/** Description HTML: bounded, then sanitized. */
const DESCRIPTION = z.string().max(PRODUCT_LIMITS.descriptionLength).transform(sanitizeRichText);

/** An option value or name. */
const OPTION_TEXT = z.string().trim().min(1).max(PRODUCT_LIMITS.optionTextLength);

const OPTION_INPUT = z.object({
  id: z.uuid().optional(),
  name: OPTION_TEXT,
  values: z
    .array(OPTION_TEXT)
    .min(1)
    .max(PRODUCT_LIMITS.valuesPerOption)
    .refine((values) => new Set(values).size === values.length, 'duplicate value'),
});

const VARIANT_INPUT = z
  .object({
    id: z.uuid().optional(),
    optionValues: z.array(OPTION_TEXT).max(PRODUCT_LIMITS.options).default([]),
    sku: createOptionalText(PRODUCT_LIMITS.codeLength),
    barcode: createOptionalText(PRODUCT_LIMITS.codeLength),
    priceMinor: MINOR_AMOUNT,
    compareAtPriceMinor: MINOR_AMOUNT.nullish().transform((value) => value ?? null),
    costMinor: MINOR_AMOUNT.nullish().transform((value) => value ?? null),
    taxable: z.boolean().default(true),
    trackQuantity: z.boolean().default(true),
    continueSellingWhenOutOfStock: z.boolean().default(false),
    lowStockThreshold: z.number().int().min(0).max(PRODUCT_LIMITS.lowStockThreshold).default(5),
    requiresShipping: z.boolean().default(true),
    weightGrams: MEASURE,
    lengthMm: MEASURE,
    widthMm: MEASURE,
    heightMm: MEASURE,
    hsCode: createOptionalText(16),
    originCountry: z
      .string()
      .regex(/^[A-Z]{2}$/u)
      .nullish()
      .transform((value) => value ?? null),
  })
  .refine(
    (variant) =>
      variant.compareAtPriceMinor === null || variant.compareAtPriceMinor > variant.priceMinor,
    { path: ['compareAtPriceMinor'] },
  );

/** A product as the editor saves it: fields, options and variants together. */
export const PRODUCT_INPUT = z
  .object({
    title: z.string().trim().min(1).max(PRODUCT_LIMITS.titleLength),
    descriptionHtml: DESCRIPTION.default(''),
    handle: z.string().max(PRODUCT_LIMITS.handleLength).transform(createProductHandle).optional(),
    status: z.enum(PRODUCT_STATUSES).default('draft'),
    publishAt: z.coerce
      .date()
      .nullish()
      .transform((value) => value ?? null),
    productType: createOptionalText(PRODUCT_LIMITS.nameLength),
    vendor: createOptionalText(PRODUCT_LIMITS.nameLength),
    tags: z
      .array(z.string().trim().min(1).max(PRODUCT_LIMITS.tagLength))
      .max(PRODUCT_LIMITS.tags)
      .default([])
      .transform((tags) => [...new Set(tags)]),
    seoTitle: createOptionalText(PRODUCT_LIMITS.seoTitleLength),
    seoDescription: createOptionalText(PRODUCT_LIMITS.seoDescriptionLength),
    options: z.array(OPTION_INPUT).max(PRODUCT_LIMITS.options).default([]),
    variants: z.array(VARIANT_INPUT).min(1).max(PRODUCT_LIMITS.variants),
  })
  .superRefine((input, issues) => {
    const names = input.options.map((option) => option.name.toLocaleLowerCase());
    names.forEach((name, index) => {
      if (names.indexOf(name) !== index) {
        issues.addIssue({ code: 'custom', path: ['options', index, 'name'], message: 'duplicate' });
      }
    });
    const seen = new Set<string>();
    input.variants.forEach((variant, index) => {
      const fits =
        variant.optionValues.length === input.options.length &&
        variant.optionValues.every((value, at) => input.options[at]?.values.includes(value));
      const key = JSON.stringify(variant.optionValues);
      if (!fits || seen.has(key)) {
        issues.addIssue({
          code: 'custom',
          path: ['variants', index, 'optionValues'],
          message: 'invalid',
        });
      }
      seen.add(key);
    });
  });
export type ProductInput = z.input<typeof PRODUCT_INPUT>;
export type ParsedProduct = z.output<typeof PRODUCT_INPUT>;

export const PRODUCT_LIST_QUERY = z.object({
  status: z.enum([...PRODUCT_STATUSES, 'all']).default('all'),
  search: z.string().trim().max(PRODUCT_LIMITS.titleLength).default(''),
  productType: z.string().trim().max(PRODUCT_LIMITS.nameLength).optional(),
  vendor: z.string().trim().max(PRODUCT_LIMITS.nameLength).optional(),
  tag: z.string().trim().max(PRODUCT_LIMITS.tagLength).optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});
export type ProductListQuery = z.input<typeof PRODUCT_LIST_QUERY>;

export const TRANSLATION_INPUT = z.object({
  locale: z.enum(STOREFRONT_LANGUAGES),
  title: createOptionalText(PRODUCT_LIMITS.titleLength),
  descriptionHtml: DESCRIPTION.nullish().transform((value) => (value?.length ? value : null)),
  seoTitle: createOptionalText(PRODUCT_LIMITS.seoTitleLength),
  seoDescription: createOptionalText(PRODUCT_LIMITS.seoDescriptionLength),
  options: z
    .record(
      z.uuid(),
      z.object({
        name: OPTION_TEXT.optional(),
        values: z.record(OPTION_TEXT, OPTION_TEXT).optional(),
      }),
    )
    .default({}),
  mediaAlt: z.record(z.uuid(), z.string().trim().max(MEDIA_LIMITS.altLength)).default({}),
});
export type ProductTranslationInput = z.input<typeof TRANSLATION_INPUT>;

export const MARKET_PRICES_INPUT = z
  .array(
    z
      .object({
        variantId: z.uuid(),
        market: z.enum(MARKET_COUNTRY_CODES as [MarketCountry, ...MarketCountry[]]),
        priceMinor: MINOR_AMOUNT,
        compareAtPriceMinor: MINOR_AMOUNT.nullish().transform((value) => value ?? null),
      })
      .refine(
        (price) =>
          price.compareAtPriceMinor === null || price.compareAtPriceMinor > price.priceMinor,
        { path: ['compareAtPriceMinor'] },
      ),
  )
  .max(PRODUCT_LIMITS.variants * MARKET_COUNTRY_CODES.length);
export type VariantMarketPriceInput = z.input<typeof MARKET_PRICES_INPUT>[number];

export const PRODUCT_IDS = z.array(z.uuid()).min(1).max(250);

/** New amounts for existing variants (P2-10 imports update by SKU). */
export const VARIANT_PRICES_INPUT = z
  .array(
    z.object({
      variantId: z.uuid(),
      priceMinor: MINOR_AMOUNT,
      compareAtPriceMinor: MINOR_AMOUNT.nullable(),
      costMinor: MINOR_AMOUNT.nullable(),
    }),
  )
  .max(PRODUCT_LIMITS.variants);
export type VariantPricesInput = z.input<typeof VARIANT_PRICES_INPUT>;

/** A date as the editor sends it for `created_at` conditions. */
const CONDITION_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** One automated-collection condition: an allowed operator, and a value of the right kind. */
const COLLECTION_CONDITION = z
  .object({
    field: z.enum(
      Object.keys(COLLECTION_CONDITION_FIELDS) as [
        CollectionConditionField,
        ...CollectionConditionField[],
      ],
    ),
    operator: z.string(),
    value: z.string().trim().max(COLLECTION_LIMITS.conditionValueLength).default(''),
  })
  .superRefine((condition, issues) => {
    const operators: readonly string[] = COLLECTION_CONDITION_FIELDS[condition.field];
    if (!operators.includes(condition.operator)) {
      issues.addIssue({ code: 'custom', path: ['operator'], message: 'invalid' });
      return;
    }
    if (!isConditionValueNeeded(condition.operator as CollectionConditionOperator)) return;
    const valid =
      condition.field === 'price'
        ? /^\d{1,15}$/u.test(condition.value) && Number(condition.value) <= MAX_MINOR_AMOUNT
        : condition.field === 'inventory_stock'
          ? /^\d{1,8}$/u.test(condition.value) &&
            Number(condition.value) <= PRODUCT_LIMITS.lowStockThreshold
          : condition.field === 'created_at'
            ? CONDITION_DATE.test(condition.value) &&
              !Number.isNaN(Date.parse(`${condition.value}T00:00:00Z`))
            : condition.value.length > 0;
    if (!valid) issues.addIssue({ code: 'custom', path: ['value'], message: 'invalid' });
  })
  .transform((condition) => ({
    field: condition.field,
    operator: condition.operator as CollectionConditionOperator,
    value: isConditionValueNeeded(condition.operator as CollectionConditionOperator)
      ? condition.value
      : '',
  }));

/** The conditions and order that decide an automated collection's products. */
export const COLLECTION_RULES_INPUT = z.object({
  match: z.enum(COLLECTION_MATCHES).default('all'),
  conditions: z.array(COLLECTION_CONDITION).max(COLLECTION_LIMITS.conditions).default([]),
  sortOrder: z.enum(COLLECTION_SORT_ORDERS).default('created_desc'),
});
export type CollectionRulesInput = z.input<typeof COLLECTION_RULES_INPUT>;

export const COLLECTION_INPUT = COLLECTION_RULES_INPUT.extend({
  title: z.string().trim().min(1).max(PRODUCT_LIMITS.titleLength),
  descriptionHtml: DESCRIPTION.default(''),
  handle: z.string().max(PRODUCT_LIMITS.handleLength).transform(createProductHandle).optional(),
  kind: z.enum(COLLECTION_KINDS),
  published: z.boolean().default(true),
  publishAt: z.coerce
    .date()
    .nullish()
    .transform((value) => value ?? null),
  image: z
    .object({
      mediaId: z.uuid(),
      alt: z.string().trim().max(MEDIA_LIMITS.altLength).default(''),
    })
    .nullish()
    .transform((value) => value ?? null),
  seoTitle: createOptionalText(PRODUCT_LIMITS.seoTitleLength),
  seoDescription: createOptionalText(PRODUCT_LIMITS.seoDescriptionLength),
  /** A manual collection's products, in order. */
  productIds: z
    .array(z.uuid())
    .max(COLLECTION_LIMITS.manualProducts)
    .default([])
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate'),
}).superRefine((input, issues) => {
  if (input.kind === 'automated' && input.conditions.length === 0) {
    issues.addIssue({ code: 'custom', path: ['conditions'], message: 'required' });
  }
  if (input.kind === 'automated' && input.sortOrder === 'manual') {
    issues.addIssue({ code: 'custom', path: ['sortOrder'], message: 'invalid' });
  }
});
export type CollectionInput = z.input<typeof COLLECTION_INPUT>;
export type ParsedCollection = z.output<typeof COLLECTION_INPUT>;

/**
 * Validates input, naming the field at fault.
 *
 * @param schema - The expected shape.
 * @param input - What the client sent.
 * @returns The parsed value.
 * @throws CatalogError `VALIDATION`.
 */
export function parseCatalogInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  return parseServiceInput(schema, input, (field) => new CatalogError('VALIDATION', field));
}
