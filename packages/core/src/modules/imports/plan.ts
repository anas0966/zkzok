/**
 * Planning an import (P2-10): turns a file's rows, with each column's field, into products
 * with their options and variants, and lists every problem by row. Pure: the same file and
 * mapping always give the same plan, so the preview and every worker batch agree. Rows are
 * grouped into a product by its key (Shopify Handle, Woo ID) or under their parent (Woo
 * Parent); a row is a variant when it carries a price or a SKU, except a parent row whose
 * product has variations.
 * @module imports
 */
import { PRODUCT_LIMITS, type ProductStatus } from '../catalog/index.ts';
import { parseDecimalUnits, parseMinorUnits, type StoreCurrency } from '../stores/index.ts';
import { readAttributeName } from './detect.ts';
import { IMPORT_LIMITS, type ImportField, type ImportIssue } from './rules.ts';
import type { ImportCounts } from './schema.ts';
import type { ImportTable } from './table.ts';

/** One column's field (`null`: not imported), in column order. */
export type ImportMapping = readonly (ImportField | null)[];

/** How the file's values are read. */
export interface PlanOptions {
  /** Prices are in the store's default currency. */
  readonly currency: StoreCurrency;
  /** Every product is created as a draft, whatever the file says. */
  readonly asDraft: boolean;
}

/** A variant as planned: its row, option values, codes, amounts and stock. */
export interface PlannedVariant {
  readonly row: number;
  readonly optionValues: string[];
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly priceMinor: number;
  readonly compareAtPriceMinor: number | null;
  readonly costMinor: number | null;
  readonly weightGrams: number | null;
  /** Units on hand to record at the chosen location, when the file says. */
  readonly quantity: number | null;
}

/** A product as planned, ready for the catalog. */
export interface PlannedProduct {
  /** Its position among the file's products (stable between preview and import). */
  readonly index: number;
  /** The spreadsheet row its product data came from. */
  readonly row: number;
  readonly title: string;
  readonly descriptionHtml: string;
  readonly vendor: string | null;
  readonly productType: string | null;
  readonly tags: string[];
  readonly status: ProductStatus;
  readonly options: { readonly name: string; readonly values: string[] }[];
  readonly variants: PlannedVariant[];
  /** Image URLs in order, each with the row it came from. */
  readonly images: { readonly url: string; readonly row: number }[];
}

/** The products a file holds, and the problems found. */
export interface ImportPlan {
  readonly products: PlannedProduct[];
  readonly issues: ImportIssue[];
}

/** A row's values by field. */
type RowValues = (field: ImportField) => string;

/** The longest value an issue keeps. */
const ISSUE_VALUE_LENGTH = 80;

/** Spreadsheet row of a data row: the header is row 1. */
const FIRST_DATA_ROW = 2;

/**
 * Reads an amount as written in exports ("1,299.00", "65,5", "$ 65.00") in minor units.
 * Zeros beyond the currency's digits are allowed ("65.000" in USD).
 *
 * @param text - The amount.
 * @param currency - The store's currency.
 * @returns The amount, `null` when empty, or `undefined` when unreadable.
 */
export function readImportAmount(text: string, currency: StoreCurrency): number | null | undefined {
  if (text.trim() === '') return null;
  let value = text.replace(/[^\d.,٠-٩٫-]/gu, '');
  if (!/[\d٠-٩]/u.test(value)) return undefined;
  if (value.includes(',') && value.includes('.')) value = value.replaceAll(',', '');
  else if ((value.match(/,/gu) ?? []).length === 1) value = value.replace(',', '.');
  else value = value.replaceAll(',', '');
  value = value.replace(/(\.\d*?)0+$/u, '$1').replace(/\.$/u, '');
  return parseMinorUnits(value, currency) ?? undefined;
}

/**
 * Reads a whole or decimal number in the given smallest unit (3 digits: kg → grams).
 *
 * @param text - The number.
 * @param digits - Decimal digits of the unit.
 * @returns The number, `null` when empty, or `undefined` when unreadable.
 */
function readImportNumber(text: string, digits: number): number | null | undefined {
  const value = text
    .trim()
    .replace(/(\.\d*?)0+$/u, '$1')
    .replace(/\.$/u, '');
  if (value === '') return null;
  return parseDecimalUnits(value, digits, 10_000_000 * 10 ** digits) ?? undefined;
}

/**
 * Reads a status as exports write it (Shopify `active`, Woo `Published` 1 / 0 / -1).
 *
 * @param text - The status.
 * @returns The catalog status.
 */
function readImportStatus(text: string): ProductStatus {
  const value = text.trim().toLowerCase();
  if (['draft', '0', 'false', 'private', 'pending', 'مسودة'].includes(value)) return 'draft';
  if (['archived', '-1', 'مؤرشف'].includes(value)) return 'archived';
  return 'active';
}

/**
 * Splits a list cell (tags, image URLs) on commas, pipes or line breaks.
 *
 * @param text - The cell.
 * @returns The trimmed, distinct, non-empty items.
 */
function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,|\n]+/u)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * Reads a variant's value of one option; a variant without one gets a dash, so every
 * variant of the product has a value for each of its options.
 *
 * @param values - The variant's option values.
 * @param index - The option.
 * @returns The value.
 */
function readOptionValue(values: readonly string[], index: number): string {
  const value = values[index] ?? '';
  return value === '' ? '—' : value;
}

/**
 * Builds a reader of one row's values by field.
 *
 * @param row - The row's cells.
 * @param mapping - Each column's field.
 * @returns The reader.
 */
function readRowValues(row: readonly string[], mapping: ImportMapping): RowValues {
  return (field) => {
    const column = mapping.indexOf(field);
    return column === -1 ? '' : (row[column] ?? '');
  };
}

/**
 * Groups the rows into products: under their parent, else by their product key, else alone.
 *
 * @param table - The file.
 * @param mapping - Each column's field.
 * @returns Each product's row indexes, in file order of their first row.
 */
function groupImportRows(table: ImportTable, mapping: ImportMapping): number[][] {
  const groups = new Map<string, number[]>();
  const bySku = new Map<string, string>();
  const read = table.rows.map((row) => readRowValues(row, mapping));
  read.forEach((readValue) => {
    const key = readValue('product_key');
    const sku = readValue('sku');
    if (key && sku && !bySku.has(sku)) bySku.set(sku, key);
  });
  read.forEach((readValue, index) => {
    const parent = readValue('parent_key').replace(/^id:/iu, '');
    const key = parent
      ? `key:${groups.has(`key:${parent}`) ? parent : (bySku.get(parent) ?? parent)}`
      : readValue('product_key')
        ? `key:${readValue('product_key')}`
        : `row:${String(index)}`;
    const rows = groups.get(key) ?? [];
    rows.push(index);
    groups.set(key, rows);
  });
  return [...groups.values()];
}

/**
 * Lists a product's image URLs from its rows: http(s) only, each once, with its row, up to
 * the per-product limit.
 *
 * @param rows - The product's rows and their values.
 * @returns The images in file order.
 */
function listPlannedImages(
  rows: readonly { readonly row: number; readonly readValue: RowValues }[],
): { url: string; row: number }[] {
  const seen = new Set<string>();
  const images: { url: string; row: number }[] = [];
  for (const entry of rows) {
    for (const url of splitList(entry.readValue('image_urls').replaceAll(/\s+/gu, ','))) {
      if (!/^https?:\/\//iu.test(url) || seen.has(url)) continue;
      seen.add(url);
      images.push({ url, row: entry.row });
    }
  }
  return images.slice(0, IMPORT_LIMITS.imagesPerProduct);
}

/**
 * Plans the products of a file. Problems are listed by row; a product with no valid variant,
 * or without a title, is left out.
 *
 * @param table - The file.
 * @param mapping - Each column's field.
 * @param options - Currency and whether everything is a draft.
 * @returns The products and the problems.
 * @see readImportAmount - how prices are read.
 */
export function planProductImport(
  table: ImportTable,
  mapping: ImportMapping,
  options: PlanOptions,
): ImportPlan {
  const issues: ImportIssue[] = [];
  const products: PlannedProduct[] = [];
  const seenSkus = new Set<string>();
  const report = (row: number, code: ImportIssue['code'], value: string, skipped: boolean) => {
    issues.push({
      row,
      code,
      skipped,
      ...(value ? { value: value.slice(0, ISSUE_VALUE_LENGTH) } : {}),
    });
  };
  for (const group of groupImportRows(table, mapping)) {
    const rows = group.map((index) => ({
      row: index + FIRST_DATA_ROW,
      readValue: readRowValues(table.rows[index] ?? [], mapping),
    }));
    const head = rows.find((entry) => entry.readValue('title')) ?? rows[0];
    if (!head) continue;
    const hasChildren = rows.some((entry) => entry.readValue('parent_key'));
    const title = head.readValue('title').slice(0, PRODUCT_LIMITS.titleLength);
    const optionNames = ([1, 2, 3] as const).map((n) => {
      const named = rows
        .map((entry) => entry.readValue(`option${String(n)}_name` as ImportField))
        .find(Boolean);
      const column = mapping.indexOf(`option${String(n)}_value` as ImportField);
      const header = column === -1 ? '' : (table.headers[column] ?? '');
      return named ?? readAttributeName(header) ?? (header || `Option ${String(n)}`);
    });
    const variants: PlannedVariant[] = [];
    const combinations = new Set<string>();
    for (const { row, readValue } of rows) {
      const isParentRow = hasChildren && !readValue('parent_key');
      const carriesVariant = readValue('price') || readValue('sale_price') || readValue('sku');
      if (isParentRow || !carriesVariant) continue;
      const regular = readImportAmount(readValue('price'), options.currency);
      const sale = readImportAmount(readValue('sale_price'), options.currency);
      const compare = readImportAmount(readValue('compare_at_price'), options.currency);
      const cost = readImportAmount(readValue('cost'), options.currency);
      if (regular === undefined || sale === undefined) {
        report(row, 'invalid_price', readValue('sale_price') || readValue('price'), true);
        continue;
      }
      const price = sale ?? regular;
      if (price === null) {
        report(row, 'missing_price', readValue('sku'), true);
        continue;
      }
      const compareAt = sale !== null && regular !== null ? regular : (compare ?? null);
      const sku = readValue('sku') || null;
      if (sku && seenSkus.has(sku)) {
        report(row, 'duplicate_sku', sku, true);
        continue;
      }
      const optionValues = ([1, 2, 3] as const).map((n) =>
        readValue(`option${String(n)}_value` as ImportField),
      );
      const combination = optionValues.join('\u0000');
      if (combinations.has(combination)) {
        report(row, 'duplicate_variant', optionValues.filter(Boolean).join(' / '), true);
        continue;
      }
      const weightKg = readImportNumber(readValue('weight_kg'), 3);
      const weightGrams = readImportNumber(readValue('weight_grams'), 0);
      const quantity = readImportNumber(readValue('quantity'), 0);
      const numbers = [cost, weightKg, weightGrams, quantity];
      if (numbers.includes(undefined)) {
        report(row, 'invalid_number', readValue('quantity') || readValue('weight_kg'), false);
      }
      if (sku) seenSkus.add(sku);
      combinations.add(combination);
      variants.push({
        row,
        optionValues,
        sku,
        barcode: readValue('barcode') || null,
        priceMinor: price,
        compareAtPriceMinor: compareAt !== null && compareAt > price ? compareAt : null,
        costMinor: cost ?? null,
        weightGrams: weightGrams ?? weightKg ?? null,
        quantity: quantity ?? null,
      });
    }
    if (!title) {
      report(head.row, 'missing_title', head.readValue('sku'), true);
      continue;
    }
    if (variants.length === 0) {
      if (!issues.some((issue) => rows.some((entry) => entry.row === issue.row))) {
        report(head.row, 'missing_price', title, true);
      }
      continue;
    }
    if (variants.length > PRODUCT_LIMITS.variants) {
      report(head.row, 'too_many_variants', title, true);
      continue;
    }
    // Options any variant uses; Shopify's single "Title / Default Title" option is none.
    const used = [0, 1, 2].filter((i) => variants.some((variant) => variant.optionValues[i]));
    const isDefaultTitle =
      variants.length === 1 &&
      used.length === 1 &&
      variants[0]?.optionValues[0] === 'Default Title';
    const kept = isDefaultTitle ? [] : used;
    const productOptions = kept.map((i) => ({
      name: optionNames[i] ?? `Option ${String(i + 1)}`,
      values: [...new Set(variants.map((variant) => readOptionValue(variant.optionValues, i)))],
    }));
    products.push({
      index: products.length,
      row: head.row,
      title,
      descriptionHtml: head.readValue('description'),
      vendor: head.readValue('vendor') || null,
      productType: head.readValue('product_type') || null,
      tags: splitList(head.readValue('tags'))
        .filter((tag) => tag.length <= PRODUCT_LIMITS.tagLength)
        .slice(0, PRODUCT_LIMITS.tags),
      status: options.asDraft ? 'draft' : readImportStatus(head.readValue('status')),
      options: productOptions,
      variants: variants.map((variant) => ({
        ...variant,
        optionValues: kept.map((i) => readOptionValue(variant.optionValues, i)),
      })),
      images: listPlannedImages(rows),
    });
  }
  return { products, issues: issues.sort((a, b) => a.row - b.row) };
}

/** What happens to each planned product, and the problems that adds. */
export interface ImportDecision {
  /** Per planned product (by index): created, updated by SKU, or skipped. */
  readonly actions: ('create' | 'update' | 'skip')[];
  /** Problems the store's existing SKUs add to the plan's own. */
  readonly issues: ImportIssue[];
}

/**
 * Decides what happens to each planned product given the SKUs already in the store: a
 * product whose SKU exists is updated (when asked; its new variants are left out) or
 * skipped; any other is created.
 *
 * @param plan - The planned products.
 * @param existingSkus - SKUs already in the store.
 * @param updateExisting - Whether existing products get the file's prices and stock.
 * @returns The action per product and the problems found.
 * @see planProductImport - the plan.
 */
export function planImportActions(
  plan: ImportPlan,
  existingSkus: ReadonlySet<string>,
  updateExisting: boolean,
): ImportDecision {
  const issues: ImportIssue[] = [];
  const actions = plan.products.map((product) => {
    const matched = product.variants.filter(
      (variant) => variant.sku && existingSkus.has(variant.sku),
    );
    if (matched.length === 0) return 'create' as const;
    if (!updateExisting) {
      for (const variant of matched) {
        issues.push({
          row: variant.row,
          code: 'sku_exists',
          value: variant.sku ?? '',
          skipped: true,
        });
      }
      return 'skip' as const;
    }
    for (const variant of product.variants) {
      if (!variant.sku || !existingSkus.has(variant.sku)) {
        issues.push({
          row: variant.row,
          code: 'new_variant_on_existing',
          ...(variant.sku ? { value: variant.sku } : {}),
          skipped: true,
        });
      }
    }
    return 'update' as const;
  });
  return { actions, issues };
}

/**
 * Counts what an import will do (the preview's numbers).
 *
 * @param plan - The planned products.
 * @param decision - What happens to each.
 * @param existingSkus - SKUs already in the store (only matched variants are updated).
 * @returns Products created and updated, rows skipped, and the variants and images handled.
 */
export function countImportActions(
  plan: ImportPlan,
  decision: ImportDecision,
  existingSkus: ReadonlySet<string>,
): ImportCounts {
  let create = 0;
  let update = 0;
  let variants = 0;
  let images = 0;
  plan.products.forEach((product, index) => {
    const action = decision.actions[index];
    if (action === 'create') {
      create += 1;
      variants += product.variants.length;
      images += product.images.length;
    } else if (action === 'update') {
      update += 1;
      variants += product.variants.filter((v) => v.sku && existingSkus.has(v.sku)).length;
    }
  });
  const skippedRows = new Set(
    [...plan.issues, ...decision.issues].filter((issue) => issue.skipped).map((issue) => issue.row),
  );
  return { create, update, skip: skippedRows.size, products: create + update, variants, images };
}
