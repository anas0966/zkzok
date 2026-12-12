/**
 * GraphQL operations of the product import (P2-10, screen 66), typed from the API's schema
 * (ADR-0015), and the upload of the file straight to storage.
 * @module admin
 */
import { requestGraphql } from './graphql-client.ts';
import { parseGraphql, type ResultOf, type VariablesOf } from './graphql/tada.ts';
import { sendFileToStorage } from './products-api.ts';

const IMPORT_FIELDS = parseGraphql(`
  fragment ProductImportFields on ProductImport {
    id status fileName byteSize source rowCount issueCount jobId
    columns { name samples field }
    options { updateExisting asDraft locationId }
    counts { create update skip products variants images }
    issues { row code value skipped }
  }
`);

/** An import as the screen shows it. */
export type ProductImportRecord = ResultOf<typeof IMPORT_FIELDS>;

const REQUEST_UPLOAD = parseGraphql(
  `mutation RequestProductImportUpload($storeId: ID!, $input: ProductImportUploadInput!) {
    requestProductImportUpload(storeId: $storeId, input: $input) {
      url fields { name value } productImport { id }
    }
  }`,
);

const SCAN_IMPORT = parseGraphql(
  `mutation ScanProductImport($storeId: ID!, $id: ID!) {
    scanProductImport(storeId: $storeId, id: $id) { ...ProductImportFields }
  }`,
  [IMPORT_FIELDS],
);

const CHECK_IMPORT = parseGraphql(
  `mutation CheckProductImport($storeId: ID!, $id: ID!, $mapping: [ImportField]!, $options: ImportOptionsInput!) {
    checkProductImport(storeId: $storeId, id: $id, mapping: $mapping, options: $options) { ...ProductImportFields }
  }`,
  [IMPORT_FIELDS],
);

/** What the mapping step sends. */
export type ImportChoices = Omit<VariablesOf<typeof CHECK_IMPORT>, 'storeId' | 'id'>;

const START_IMPORT = parseGraphql(
  `mutation StartProductImport($storeId: ID!, $id: ID!) {
    startProductImport(storeId: $storeId, id: $id) { ...ProductImportFields }
  }`,
  [IMPORT_FIELDS],
);

const PRODUCT_IMPORT = parseGraphql(
  `query ProductImport($storeId: ID!, $id: ID!) { productImport(storeId: $storeId, id: $id) { ...ProductImportFields } }`,
  [IMPORT_FIELDS],
);

const BACKGROUND_JOB = parseGraphql(`
  query ImportJob($storeId: ID!, $id: ID!) {
    backgroundJob(storeId: $storeId, id: $id) {
      id status progressDone progressTotal error counts { name value }
    }
  }
`);

/** The job running an import. */
export type ImportJobRecord = ResultOf<typeof BACKGROUND_JOB>['backgroundJob'];

const CANCEL_JOB = parseGraphql(`
  mutation CancelImportJob($storeId: ID!, $id: ID!) { cancelBackgroundJob(storeId: $storeId, id: $id) { id } }
`);

/**
 * Uploads a file for a new import: asks for a signed form, sends the file to storage, then
 * has the API scan it (its columns, samples and a suggested mapping).
 *
 * @param storeId - The store.
 * @param file - The chosen file (.csv or .xlsx).
 * @param onProgress - Called with the share sent, 0 to 1.
 * @returns The scanned import.
 * @throws GraphqlRequestError (`VALIDATION`, `INVALID_FILE`), or Error `UPLOAD_REFUSED` /
 *   `NETWORK` from storage.
 */
export async function uploadImportFile(
  storeId: string,
  file: File,
  onProgress: (share: number) => void,
): Promise<ProductImportRecord> {
  const upload = (
    await requestGraphql(REQUEST_UPLOAD, {
      storeId,
      input: { fileName: file.name, byteSize: file.size },
    })
  ).requestProductImportUpload;
  await sendFileToStorage(upload, file, onProgress);
  return (await requestGraphql(SCAN_IMPORT, { storeId, id: upload.productImport.id }))
    .scanProductImport;
}

/**
 * Previews an import with a mapping and options (nothing is created).
 *
 * @param storeId - The store.
 * @param id - The import.
 * @param choices - One field per column, and the options.
 * @returns The import with its counts and problems.
 */
export async function submitImportChoices(
  storeId: string,
  id: string,
  choices: ImportChoices,
): Promise<ProductImportRecord> {
  return (await requestGraphql(CHECK_IMPORT, { storeId, id, ...choices })).checkProductImport;
}

/**
 * Starts a previewed import as a background job.
 *
 * @param storeId - The store.
 * @param id - The import.
 * @returns The import with its job.
 */
export async function startImportJob(storeId: string, id: string): Promise<ProductImportRecord> {
  return (await requestGraphql(START_IMPORT, { storeId, id })).startProductImport;
}

/**
 * Reads an import.
 *
 * @param storeId - The store.
 * @param id - The import.
 * @returns The import.
 */
export async function fetchImportRecord(storeId: string, id: string): Promise<ProductImportRecord> {
  return (await requestGraphql(PRODUCT_IMPORT, { storeId, id })).productImport;
}

/**
 * Reads the job running an import, for its progress and outcome.
 *
 * @param storeId - The store.
 * @param id - The job.
 * @returns The job.
 */
export async function fetchImportJob(storeId: string, id: string): Promise<ImportJobRecord> {
  return (await requestGraphql(BACKGROUND_JOB, { storeId, id })).backgroundJob;
}

/**
 * Asks a running import to stop (products already imported stay).
 *
 * @param storeId - The store.
 * @param jobId - The import's job.
 * @returns Resolves once asked.
 */
export async function cancelImportJob(storeId: string, jobId: string): Promise<void> {
  await requestGraphql(CANCEL_JOB, { storeId, id: jobId });
}
