/**
 * The collection editor's form (Figma 65): what the merchant types, and the conversions
 * between it and the API. Prices in conditions are typed in the store currency and sent in
 * minor units (ADR-0016). Pure functions, tested without a browser.
 * @module admin
 */
import {
  COLLECTION_CONDITION_FIELDS,
  PRODUCT_LIMITS,
  isConditionValueNeeded,
  type CollectionConditionField,
  type CollectionConditionOperator,
  type CollectionKind,
  type CollectionMatch,
  type CollectionSortOrder,
} from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorUnits, parseMinorUnits } from '@zkzok/core/stores/money';
import type {
  CollectionDetailsRecord,
  CollectionInput,
  CollectionProductRecord,
  CollectionRules,
} from '../collections-api.ts';
import {
  createFormKey,
  formatLocalDateTime,
  parseLocalDateTime,
  type ProductFormError,
  type ProductFormErrors,
} from '../product-editor/form.ts';
import type { MediaItem } from '../product-editor/media-card.tsx';

/** One condition row, as typed. */
export interface ConditionForm {
  /** A stable key for React (rows can be removed from the middle). */
  readonly key: string;
  readonly field: CollectionConditionField;
  readonly operator: CollectionConditionOperator;
  /** Text; a decimal amount for `price`; `YYYY-MM-DD` for `created_at`. */
  readonly value: string;
}

/** Everything the collection editor edits. */
export interface CollectionForm {
  readonly title: string;
  readonly descriptionHtml: string;
  readonly handle: string;
  readonly kind: CollectionKind;
  readonly match: CollectionMatch;
  readonly conditions: readonly ConditionForm[];
  readonly sortOrder: CollectionSortOrder;
  readonly published: boolean;
  /** `datetime-local` value, or empty for at once. */
  readonly publishAt: string;
  /** The image (at most one), as the media card edits it. */
  readonly media: readonly MediaItem[];
  readonly seoTitle: string;
  readonly seoDescription: string;
  /** A manual collection's products, in order. */
  readonly products: readonly CollectionProductRecord[];
}

/**
 * A new condition row: the first field and operator, no value.
 *
 * @param field - The field to start with.
 * @returns The row.
 */
export function createConditionForm(field: CollectionConditionField = 'tag'): ConditionForm {
  const [operator = 'equals'] = COLLECTION_CONDITION_FIELDS[field];
  return { key: createFormKey(), field, operator, value: '' };
}

/**
 * The form of a new collection: automated, by one tag condition, newest first, shown.
 *
 * @returns The form.
 */
export function createEmptyCollectionForm(): CollectionForm {
  return {
    title: '',
    descriptionHtml: '',
    handle: '',
    kind: 'automated',
    match: 'all',
    conditions: [createConditionForm()],
    sortOrder: 'created_desc',
    published: true,
    publishAt: '',
    media: [],
    seoTitle: '',
    seoDescription: '',
    products: [],
  };
}

/**
 * Changes a condition row's field, keeping its operator when the new field allows it.
 *
 * @param condition - The row.
 * @param field - The new field.
 * @returns The changed row (its value cleared when its kind changes).
 */
export function updateConditionField(
  condition: ConditionForm,
  field: CollectionConditionField,
): ConditionForm {
  const operators: readonly CollectionConditionOperator[] = COLLECTION_CONDITION_FIELDS[field];
  const operator = operators.includes(condition.operator)
    ? condition.operator
    : (operators[0] ?? condition.operator);
  const sameKind = readValueKind(field) === readValueKind(condition.field);
  return { ...condition, field, operator, value: sameKind ? condition.value : '' };
}

/**
 * What kind of value a condition field takes.
 *
 * @param field - The field.
 * @returns `amount` (money), `count` (whole units), `date` or `text`.
 */
export function readValueKind(
  field: CollectionConditionField,
): 'amount' | 'count' | 'date' | 'text' {
  if (field === 'price') return 'amount';
  if (field === 'inventory_stock') return 'count';
  if (field === 'created_at') return 'date';
  return 'text';
}

/**
 * Turns a saved collection into the form.
 *
 * @param collection - The collection as the API sends it.
 * @param currency - The store currency (for price conditions).
 * @returns The form.
 * @see convertCollectionFormToInput - the way back.
 */
export function convertCollectionToForm(
  collection: CollectionDetailsRecord,
  currency: StoreCurrency,
): CollectionForm {
  return {
    title: collection.title,
    descriptionHtml: collection.descriptionHtml,
    handle: collection.handle,
    kind: collection.kind,
    match: collection.match,
    conditions:
      collection.kind === 'automated'
        ? collection.conditions.map((condition) => ({
            key: createFormKey(),
            field: condition.field,
            operator: condition.operator,
            value:
              condition.field === 'price' && condition.value
                ? formatMinorUnits(Number(condition.value), currency)
                : condition.value,
          }))
        : [createConditionForm()],
    sortOrder: collection.sortOrder,
    published: collection.published,
    publishAt: collection.publishAt ? formatLocalDateTime(collection.publishAt) : '',
    media: collection.image ? [{ image: collection.image, alt: collection.image.alt }] : [],
    seoTitle: collection.seoTitle ?? '',
    seoDescription: collection.seoDescription ?? '',
    products: collection.products,
  };
}

/**
 * Checks the conditions and turns them into what the API reads (prices in minor units).
 *
 * @param form - The form.
 * @param currency - The store currency.
 * @returns The rules, or the problems by `conditions.<n>.value`.
 */
export function convertConditionsToRules(
  form: Pick<CollectionForm, 'match' | 'conditions' | 'sortOrder'>,
  currency: StoreCurrency,
): { readonly rules: CollectionRules } | { readonly errors: ProductFormErrors } {
  const errors: Record<string, ProductFormError> = {};
  const conditions = form.conditions.map((condition, index) => {
    const field = `conditions.${String(index)}.value`;
    const value = condition.value.trim();
    if (!isConditionValueNeeded(condition.operator)) {
      return { field: condition.field, operator: condition.operator, value: '' };
    }
    if (value === '') errors[field] = 'required';
    else if (value.length > PRODUCT_LIMITS.titleLength) errors[field] = 'tooLong';
    if (condition.field === 'price' && value !== '') {
      const minor = parseMinorUnits(value, currency);
      if (minor === null) errors[field] = 'amount';
      return { field: condition.field, operator: condition.operator, value: String(minor ?? 0) };
    }
    if (condition.field === 'inventory_stock' && value !== '' && !/^\d{1,8}$/u.test(value)) {
      errors[field] = 'invalid';
    }
    return { field: condition.field, operator: condition.operator, value };
  });
  if (conditions.length === 0) errors['conditions'] = 'required';
  if (Object.keys(errors).length > 0) return { errors };
  return {
    rules: {
      match: form.match,
      conditions,
      sortOrder: form.sortOrder === 'manual' ? 'created_desc' : form.sortOrder,
    },
  };
}

/**
 * Checks the form and turns it into what the API saves. Problems are named by field, as the
 * server names them (`conditions.1.value`), so both show the same way.
 *
 * @param form - The form.
 * @param currency - The store currency.
 * @returns The input, or the problems by field.
 * @see convertCollectionToForm - the way out.
 */
export function convertCollectionFormToInput(
  form: CollectionForm,
  currency: StoreCurrency,
): { readonly input: CollectionInput } | { readonly errors: ProductFormErrors } {
  const errors: Record<string, ProductFormError> = {};
  if (form.title.trim() === '') errors['title'] = 'required';
  const automated = form.kind === 'automated';
  const rules = automated ? convertConditionsToRules(form, currency) : null;
  if (rules && 'errors' in rules) Object.assign(errors, rules.errors);
  if (Object.keys(errors).length > 0) return { errors };
  const [image] = form.media;
  return {
    input: {
      title: form.title.trim(),
      descriptionHtml: form.descriptionHtml,
      handle: form.handle.trim() || null,
      kind: form.kind,
      match: form.match,
      conditions: rules && 'rules' in rules ? rules.rules.conditions : [],
      sortOrder: automated && form.sortOrder === 'manual' ? 'created_desc' : form.sortOrder,
      published: form.published,
      publishAt: parseLocalDateTime(form.publishAt),
      image: image ? { mediaId: image.image.id, alt: image.alt.trim() } : null,
      seoTitle: form.seoTitle.trim() || null,
      seoDescription: form.seoDescription.trim() || null,
      productIds: automated ? [] : form.products.map((product) => product.id),
    },
  };
}
