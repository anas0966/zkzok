/**
 * The product import screen's logic (P2-10, screen 66) without React: which step an import
 * is at, how sure each column's match is, the CSV template, and the skipped rows' report.
 * @module admin
 */
import type { ImportField, ImportIssueCode } from '@zkzok/core/imports/rules';
import { buildCsv } from './csv.ts';

/** The steps of the screen: 66a upload, 66 mapping, 66c review, 66d importing, 66e result. */
export type ImportStep = 'upload' | 'map' | 'review' | 'importing' | 'done';

/** How sure a column's field is: matched, worth checking, or not imported. */
export type ColumnMatch = 'matched' | 'check' | 'skipped';

/** Fields whose meaning differs between platforms, so a match is worth a look. */
const REVIEW_FIELDS: ReadonlySet<ImportField> = new Set([
  'sale_price',
  'compare_at_price',
  'cost',
  'weight_grams',
  'weight_kg',
  'status',
  'parent_key',
]);

/**
 * Tells which step an import is at, from its status and its job's.
 *
 * @param status - The import's status (none before a file is chosen).
 * @param jobStatus - Its job's status, once started.
 * @returns The step.
 */
export function readImportStep(status: string | null, jobStatus: string | null): ImportStep {
  if (status === null || status === 'uploaded') return 'upload';
  if (status === 'analyzed') return 'map';
  if (status === 'previewed') return 'review';
  if (
    status === 'importing' &&
    jobStatus !== 'succeeded' &&
    jobStatus !== 'failed' &&
    jobStatus !== 'cancelled'
  ) {
    return 'importing';
  }
  return 'done';
}

/**
 * Tells how sure a column's match is.
 *
 * @param field - The column's field, or `null` when not imported.
 * @param suggested - The field the scan suggested.
 * @returns `skipped` when not imported, `check` when changed or ambiguous, else `matched`.
 */
export function readColumnMatch(
  field: ImportField | null,
  suggested: ImportField | null,
): ColumnMatch {
  if (field === null) return 'skipped';
  if (field !== suggested || REVIEW_FIELDS.has(field)) return 'check';
  return 'matched';
}

/**
 * Lists the fields still free for one column: its own and those no other column took.
 *
 * @param mapping - Every column's field.
 * @param column - The column.
 * @param fields - All fields, in the order the select offers them.
 * @returns The fields it may choose.
 */
export function listFreeFields(
  mapping: readonly (ImportField | null)[],
  column: number,
  fields: readonly ImportField[],
): ImportField[] {
  const taken = new Set(mapping.filter((field, index) => field !== null && index !== column));
  return fields.filter((field) => !taken.has(field));
}

/** The template's columns (Shopify's names, which every importer recognises). */
const TEMPLATE_HEADERS = [
  'Handle',
  'Title',
  'Body (HTML)',
  'Vendor',
  'Type',
  'Tags',
  'Option1 Name',
  'Option1 Value',
  'Variant SKU',
  'Variant Price',
  'Variant Compare At Price',
  'Variant Inventory Qty',
  'Image Src',
] as const;

/**
 * Builds the CSV template: the columns and two example rows (one product in two sizes).
 *
 * @returns The CSV text.
 * @see buildCsv - the format.
 */
export function buildImportTemplateCsv(): string {
  return buildCsv(TEMPLATE_HEADERS, [
    [
      'linen-shirt',
      'Linen Shirt',
      '<p>Light linen.</p>',
      'Olive & Co',
      'Shirt',
      'linen, summer',
      'Size',
      'M',
      'LS-M',
      '49.00',
      '65.00',
      '12',
      'https://example.com/shirt.jpg',
    ],
    ['linen-shirt', '', '', '', '', '', 'Size', 'L', 'LS-L', '49.00', '', '3', ''],
  ]);
}

/**
 * Builds the skipped rows' report: row, problem and value, with formulas neutralised.
 *
 * @param headings - Column titles, in the admin's language.
 * @param issues - The problems.
 * @param describe - Names a problem in the admin's language.
 * @returns The CSV text.
 */
export function buildIssuesCsv(
  headings: readonly [string, string, string],
  issues: readonly {
    readonly row: number;
    readonly code: ImportIssueCode;
    readonly value?: string | null;
  }[],
  describe: (code: ImportIssueCode) => string,
): string {
  return buildCsv(
    headings,
    issues.map((issue) => [String(issue.row), describe(issue.code), issue.value ?? '']),
  );
}
