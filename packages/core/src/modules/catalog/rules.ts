/**
 * Pure rules of the catalog (P2-02): statuses, limits, handles, publishing and variant
 * combinations, and collections' kinds, conditions and orders (P2-06). Dependency-free, so the admin applies exactly what the server enforces.
 * @module catalog
 */

/** Where a product is: a draft, on sale (from `publishAt`, if set), or archived. */
export const PRODUCT_STATUSES = ['draft', 'active', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** How much one product may hold, and how long its texts may be. */
export const PRODUCT_LIMITS = {
  options: 3,
  valuesPerOption: 100,
  variants: 100,
  tags: 50,
  tagLength: 64,
  titleLength: 255,
  handleLength: 255,
  nameLength: 120,
  optionTextLength: 64,
  codeLength: 64,
  /** The largest low-stock alert level a variant may have (P2-08). */
  lowStockThreshold: 10_000_000,
  seoTitleLength: 70,
  seoDescriptionLength: 320,
  /** Description HTML as sent, before sanitizing. */
  descriptionLength: 100_000,
} as const;

/** Arabic vowel marks (tashkeel) and the tatweel stretch: not part of a word's spelling. */
const ARABIC_MARKS = /\u0640|[\u064B-\u065F]|\u0670/gu;

/** The handle given when a title has no letter or digit to build one from. */
const FALLBACK_HANDLE = 'product';

/**
 * Builds a product's address from its title: letters (Arabic or Latin, lowercased, without
 * Arabic vowel marks) and digits, joined by single hyphens.
 *
 * @param title - The product title.
 * @returns The handle, at most `PRODUCT_LIMITS.handleLength` characters.
 */
export function createProductHandle(title: string): string {
  const words = title
    .normalize('NFC')
    .replace(ARABIC_MARKS, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return createHandleWithSuffix(words.join('-'), '').replace(/-+$/u, '') || FALLBACK_HANDLE;
}

/** Splits text into user-perceived characters, so cutting never breaks one. */
const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * Cuts a handle so that it, with a suffix (e.g. `-2` for a taken one), fits the length limit,
 * without splitting a character.
 *
 * @param handle - The handle.
 * @param suffix - What to append (may be empty).
 * @returns The handle and suffix, at most `PRODUCT_LIMITS.handleLength` characters.
 */
export function createHandleWithSuffix(handle: string, suffix: string): string {
  const room = PRODUCT_LIMITS.handleLength - suffix.length;
  const characters = Array.from(GRAPHEMES.segment(handle), (part) => part.segment);
  return characters.slice(0, room).join('') + suffix;
}

/**
 * Tells whether a product is on sale now: active, and its publishing time (if any) has come.
 *
 * @param product - Its status and publishing time.
 * @param now - The moment to judge at.
 * @returns True when shoppers may see it.
 */
export function isProductPublished(
  product: { readonly status: ProductStatus; readonly publishAt: Date | null },
  now: Date = new Date(),
): boolean {
  return product.status === 'active' && (!product.publishAt || product.publishAt <= now);
}

/**
 * Lists every combination of option values, in option order (the variants the editor offers
 * to create). A product with no options has one, empty, combination.
 *
 * @param options - The options and their values, in order.
 * @returns The combinations.
 */
export function listVariantCombinations(
  options: readonly { readonly values: readonly string[] }[],
): string[][] {
  return options.reduce<string[][]>(
    (combinations, option) =>
      combinations.flatMap((combination) => option.values.map((value) => [...combination, value])),
    [[]],
  );
}

/** How a collection gets its products (P2-06): picked one by one, or by conditions. */
export const COLLECTION_KINDS = ['manual', 'automated'] as const;
export type CollectionKind = (typeof COLLECTION_KINDS)[number];

/** Whether an automated collection's products must meet every condition or any one. */
export const COLLECTION_MATCHES = ['all', 'any'] as const;
export type CollectionMatch = (typeof COLLECTION_MATCHES)[number];

/** How a collection's products are ordered; `manual` is for manual collections only. */
export const COLLECTION_SORT_ORDERS = [
  'manual',
  'title_asc',
  'title_desc',
  'price_asc',
  'price_desc',
  'created_desc',
  'created_asc',
] as const;
export type CollectionSortOrder = (typeof COLLECTION_SORT_ORDERS)[number];

/**
 * What an automated collection's conditions can test, and with which operators.
 * `inventory_stock` is the available stock of all the product's variants in the store's
 * locations (P2-08); sales conditions arrive with orders.
 */
export const COLLECTION_CONDITION_FIELDS = {
  title: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with'],
  product_type: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with'],
  vendor: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with'],
  tag: ['equals', 'not_equals'],
  price: ['greater_than', 'less_than', 'equals'],
  compare_at_price: ['is_set', 'is_not_set'],
  created_at: ['after', 'before'],
  inventory_stock: ['greater_than', 'less_than', 'equals'],
} as const;
export type CollectionConditionField = keyof typeof COLLECTION_CONDITION_FIELDS;
export type CollectionConditionOperator =
  (typeof COLLECTION_CONDITION_FIELDS)[CollectionConditionField][number];

/** One condition: a field, an operator it allows, and a value (none for is_set / is_not_set). */
export interface CollectionCondition {
  readonly field: CollectionConditionField;
  readonly operator: CollectionConditionOperator;
  /**
   * Text; minor units for `price`; a whole number for `inventory_stock`; a date (YYYY-MM-DD)
   * for `created_at`; empty when unused.
   */
  readonly value: string;
}

/** How much one collection may hold, and how long its texts may be. */
export const COLLECTION_LIMITS = {
  conditions: 20,
  conditionValueLength: 255,
  manualProducts: 1_000,
} as const;

/**
 * Lists the operators a condition field allows, in the order the editor offers them.
 *
 * @param field - The field.
 * @returns Its operators.
 */
export function listConditionOperators(
  field: CollectionConditionField,
): readonly CollectionConditionOperator[] {
  return COLLECTION_CONDITION_FIELDS[field];
}

/**
 * Tells whether a condition's operator needs a value (`is_set` and `is_not_set` do not).
 *
 * @param operator - The operator.
 * @returns True when the condition needs a value.
 */
export function isConditionValueNeeded(operator: CollectionConditionOperator): boolean {
  return operator !== 'is_set' && operator !== 'is_not_set';
}

/**
 * Tells whether shoppers see a collection now: published, and its time (if any) has come.
 *
 * @param collection - Whether it is published and from when.
 * @param now - The moment to judge at.
 * @returns True when shoppers may see it.
 * @see isProductPublished - the same for products.
 */
export function isCollectionVisible(
  collection: { readonly published: boolean; readonly publishAt: Date | null },
  now: Date = new Date(),
): boolean {
  return collection.published && (!collection.publishAt || collection.publishAt <= now);
}

/** A variant's prices, as saved: price, compare-at price and cost, in minor units. */
export interface VariantPrices {
  readonly id: string;
  readonly priceMinor: number;
  readonly compareAtPriceMinor: number | null;
  readonly costMinor?: number | null;
}

/**
 * Lists the variants whose price, compare-at price or cost changed in a save (P2-11: the
 * audit log records price changes, not every save). New and removed variants do not count.
 *
 * @param before - The variants before the save.
 * @param after - The variants after it.
 * @returns The ids of the variants whose prices changed.
 */
export function listChangedPriceVariants(
  before: readonly VariantPrices[],
  after: readonly VariantPrices[],
): string[] {
  const previous = new Map(before.map((variant) => [variant.id, variant]));
  return after.flatMap((variant) => {
    const old = previous.get(variant.id);
    if (!old) return [];
    const changed =
      old.priceMinor !== variant.priceMinor ||
      old.compareAtPriceMinor !== variant.compareAtPriceMinor ||
      (old.costMinor ?? null) !== (variant.costMinor ?? null);
    return changed ? [variant.id] : [];
  });
}
