/**
 * Public entry of the imports module (P2-10): product imports from CSV or Excel, including
 * Shopify, WooCommerce and Salla exports. The pure rules also have a dependency-free entry
 * for the browser: `@zkzok/core/imports/rules`.
 * @module imports
 */
export * from './rules.ts';
export { ImportError, type ImportErrorCode } from './access.ts';
export {
  detectImportSource,
  normalizeHeader,
  readAttributeName,
  suggestImportMapping,
} from './detect.ts';
export {
  planProductImport,
  readImportAmount,
  type ImportMapping,
  type ImportPlan,
  type PlannedProduct,
  type PlannedVariant,
  type PlanOptions,
} from './plan.ts';
export {
  detectCsvDelimiter,
  readImportTable,
  readZipUnzippedSize,
  type ImportTable,
} from './table.ts';
export { countImportActions, planImportActions, type ImportDecision } from './plan.ts';
export {
  productImports,
  type ImportColumn,
  type ImportCounts,
  type ImportOptions,
} from './schema.ts';
export {
  scanProductImport,
  findProductImport,
  planStoredImport,
  checkProductImport,
  readStoredImportTable,
  requestProductImportUpload,
  startProductImport,
  type ImportChoices,
  type ImportChoicesInput,
  type ImportUpload,
  type ImportUploadInput,
  type ProductImport,
} from './service.ts';
export { registerImportGraphql } from './graphql.ts';
export {
  countImportProducts,
  markProductImportFinished,
  runProductImportBatch,
  type ImportBatchCounts,
  type ImportEnding,
  type ImportRunContext,
} from './run.ts';
