/**
 * Pure rules of the imports module (P2-10): the fields a column can map to, the platforms
 * whose exports are recognised, accepted files, limits, and why a row can be refused.
 * Dependency-free, so the admin applies exactly what the server enforces.
 * @module imports
 */

/**
 * What a column can fill. `product_key` groups rows into one product (Shopify Handle, Woo
 * ID); `parent_key` puts a variation under its product (Woo Parent). Option names left
 * unmapped come from the value column's header (`attribute:pa_size` → "Size").
 */
export const IMPORT_FIELDS = [
  'product_key',
  'parent_key',
  'title',
  'description',
  'vendor',
  'product_type',
  'tags',
  'status',
  'option1_name',
  'option1_value',
  'option2_name',
  'option2_value',
  'option3_name',
  'option3_value',
  'sku',
  'barcode',
  'price',
  'sale_price',
  'compare_at_price',
  'cost',
  'weight_grams',
  'weight_kg',
  'quantity',
  'image_urls',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

/** Whose export a file is, as recognised from its headers. */
export const IMPORT_SOURCES = ['shopify', 'woocommerce', 'salla', 'generic'] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

/** Accepted files, by extension, with the type the upload form fixes. */
export const IMPORT_FILE_TYPES = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;
export type ImportFileType = keyof typeof IMPORT_FILE_TYPES;

/** Where an import stands. */
export const IMPORT_STATUSES = [
  'uploaded',
  'analyzed',
  'previewed',
  'importing',
  'finished',
] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** How large a file may be, and how much of it is read. */
export const IMPORT_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  /** Data rows (the header row is not counted). */
  maxRows: 5_000,
  maxColumns: 200,
  maxCellLength: 10_000,
  fileNameLength: 255,
  /** Sample values shown per column when mapping. */
  samples: 3,
  /** Issues kept on an import (the rest are counted). */
  maxIssues: 500,
  /** Images fetched per product. */
  imagesPerProduct: 10,
  /** Products handled per worker batch. */
  batchSize: 25,
  /** An Excel file may not expand beyond this when unzipped. */
  maxUnzippedBytes: 100 * 1024 * 1024,
} as const;

/** Why a row or product was skipped, or imported with less than it asked for. */
export const IMPORT_ISSUE_CODES = [
  'missing_title',
  'missing_price',
  'invalid_price',
  'invalid_number',
  'too_many_options',
  'too_many_variants',
  'duplicate_variant',
  'duplicate_sku',
  'sku_exists',
  'new_variant_on_existing',
  'image_failed',
  'failed',
] as const;
export type ImportIssueCode = (typeof IMPORT_ISSUE_CODES)[number];

/** One problem found in a file: its row (as numbered in a spreadsheet), why, and the value. */
export interface ImportIssue {
  readonly row: number;
  readonly code: ImportIssueCode;
  /** The value at fault (a SKU, a price, an image URL), shortened. */
  readonly value?: string;
  /** True when the row (or its product) was skipped; false when only part was left out. */
  readonly skipped: boolean;
}

/**
 * Finds a file's type from its name, or `null` when it is not accepted.
 *
 * @param fileName - The file's name.
 * @returns `csv`, `xlsx`, or `null`.
 */
export function readImportFileType(fileName: string): ImportFileType | null {
  const extension = /\.([a-z0-9]+)$/iu.exec(fileName.trim())?.[1]?.toLowerCase();
  return extension === 'csv' || extension === 'xlsx' ? extension : null;
}
