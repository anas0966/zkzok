// Product imports in memory for the admin's jsdom tests (P2-10, screen 66): the scan of an
// uploaded file, the preview of a mapping, the start of the job and its progress.

/** An import as the fake API keeps it. */
export type FakeImport = Record<string, unknown> & { id: string; status: string };

/** The fake imports and their job. */
export const fakeImports: {
  imports: FakeImport[];
  /** The columns a scan finds: `{ name, samples, field }`. */
  columns: Record<string, unknown>[];
  /** The preview's counts and problems. */
  preview: { counts: Record<string, number>; issues: Record<string, unknown>[] };
  /** The job of the started import: status, progress and counts. */
  job: Record<string, unknown>;
  /** A code a scan refuses with, and its field. */
  refuseScan: { code: string; field: string } | null;
  /** What each preview was sent: `{ mapping, options }`. */
  choices: Record<string, unknown>[];
  cancelled: string[];
} = {
  imports: [],
  columns: [],
  preview: { counts: {}, issues: [] },
  job: {},
  refuseScan: null,
  choices: [],
  cancelled: [],
};

/** The id of the first fake import (a UUID, as the address requires). */
export const FAKE_IMPORT_ID = '0193f5b0-0000-7000-8000-000000000001';
/** The id of its job. */
export const FAKE_JOB_ID = '0193f5b0-0000-7000-8000-0000000000aa';

/**
 * Answers the import operations, or `undefined` for other operations; a refused scan
 * answers `{ errors }` in place of the data.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The data, `{ refused }`, or `undefined`.
 */
export function answerImportGraphql(
  query: string,
  variables: Record<string, unknown>,
): { readonly refused: { code: string; field: string } } | Record<string, unknown> | undefined {
  const find = () => fakeImports.imports.find((item) => item.id === variables['id']) ?? null;
  if (query.includes('mutation RequestProductImportUpload')) {
    const input = variables['input'] as { fileName: string; byteSize: number };
    fakeImports.imports.push({
      id: FAKE_IMPORT_ID,
      status: 'uploaded',
      fileName: input.fileName,
      byteSize: input.byteSize,
      source: null,
      rowCount: null,
      issueCount: 0,
      jobId: null,
      columns: [],
      options: null,
      counts: null,
      issues: [],
    });
    return {
      requestProductImportUpload: {
        url: 'https://storage.test/bucket',
        fields: [{ name: 'key', value: 'imports/file' }],
        productImport: { id: FAKE_IMPORT_ID },
      },
    };
  }
  if (query.includes('mutation ScanProductImport')) {
    if (fakeImports.refuseScan) return { refused: fakeImports.refuseScan };
    const item = find();
    if (item) {
      Object.assign(item, {
        status: 'analyzed',
        source: 'shopify',
        rowCount: 3,
        columns: fakeImports.columns,
      });
    }
    return { scanProductImport: item };
  }
  if (query.includes('mutation CheckProductImport')) {
    const item = find();
    fakeImports.choices.push({ mapping: variables['mapping'], options: variables['options'] });
    if (item) {
      const mapping = variables['mapping'] as (string | null)[];
      Object.assign(item, {
        status: 'previewed',
        options: variables['options'],
        columns: (item['columns'] as Record<string, unknown>[]).map((column, index) => ({
          ...column,
          field: mapping[index] ?? null,
        })),
        counts: fakeImports.preview.counts,
        issues: fakeImports.preview.issues,
        issueCount: fakeImports.preview.issues.length,
      });
    }
    return { checkProductImport: item };
  }
  if (query.includes('mutation StartProductImport')) {
    const item = find();
    if (item) Object.assign(item, { status: 'importing', jobId: FAKE_JOB_ID });
    return { startProductImport: item };
  }
  if (query.includes('query ProductImport(')) return { productImport: find() };
  if (query.includes('query ImportJob')) {
    return {
      backgroundJob: {
        id: FAKE_JOB_ID,
        status: 'running',
        progressDone: 0,
        progressTotal: 0,
        error: null,
        counts: [],
        ...fakeImports.job,
      },
    };
  }
  if (query.includes('mutation CancelImportJob')) {
    fakeImports.cancelled.push(String(variables['id']));
    fakeImports.job = { ...fakeImports.job, status: 'cancelled' };
    return { cancelBackgroundJob: { id: FAKE_JOB_ID } };
  }
  return undefined;
}
