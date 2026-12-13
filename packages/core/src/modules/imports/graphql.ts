/**
 * The imports module's part of the admin GraphQL API (P2-10, screen 66): upload a file, scan
 * it, check a mapping (the preview), start the import, and read an import back. Everything
 * needs `products` in the store (edit to change, view to read); the services check again.
 * @module imports
 */
import {
  UploadFieldType,
  builder,
  listUploadFields,
  removeNullFields,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import {
  IMPORT_FIELDS,
  IMPORT_ISSUE_CODES,
  IMPORT_SOURCES,
  IMPORT_STATUSES,
  type ImportField,
  type ImportIssue,
} from './rules.ts';
import { runStoreAudited } from '../stores/index.ts';
import type { ImportCounts, ImportOptions } from './schema.ts';
import {
  checkProductImport,
  findProductImport,
  requestProductImportUpload,
  scanProductImport,
  startProductImport,
  type ImportUpload,
  type ProductImport,
} from './service.ts';

const ImportFieldEnum = builder.enumType('ImportField', { values: IMPORT_FIELDS });
const ImportSourceEnum = builder.enumType('ImportSource', { values: IMPORT_SOURCES });
const ImportStatusEnum = builder.enumType('ImportStatus', { values: IMPORT_STATUSES });
const ImportIssueCodeEnum = builder.enumType('ImportIssueCode', { values: IMPORT_ISSUE_CODES });

const ImportColumnType = builder
  .objectRef<{ name: string; samples: string[]; field: ImportField | null }>('ImportColumn')
  .implement({
    description: 'A column of the file: its header, first values, and the field it fills.',
    fields: (t) => ({
      name: t.exposeString('name'),
      samples: t.exposeStringList('samples'),
      field: t.field({ type: ImportFieldEnum, nullable: true, resolve: (column) => column.field }),
    }),
  });

const ImportIssueType = builder.objectRef<ImportIssue>('ImportIssue').implement({
  description: 'A problem in the file, by its spreadsheet row.',
  fields: (t) => ({
    row: t.exposeInt('row'),
    code: t.field({ type: ImportIssueCodeEnum, resolve: (issue) => issue.code }),
    value: t.string({ nullable: true, resolve: (issue) => issue.value ?? null }),
    skipped: t.exposeBoolean('skipped'),
  }),
});

const ImportCountsType = builder.objectRef<ImportCounts>('ImportCounts').implement({
  fields: (t) => ({
    create: t.exposeInt('create'),
    update: t.exposeInt('update'),
    skip: t.exposeInt('skip'),
    products: t.exposeInt('products'),
    variants: t.exposeInt('variants'),
    images: t.exposeInt('images'),
  }),
});

const ImportOptionsType = builder.objectRef<ImportOptions>('ImportOptions').implement({
  fields: (t) => ({
    updateExisting: t.exposeBoolean('updateExisting'),
    asDraft: t.exposeBoolean('asDraft'),
    locationId: t.exposeID('locationId', { nullable: true }),
  }),
});

const ProductImportType = builder.objectRef<ProductImport>('ProductImport').implement({
  description: 'Screen 66: a product import, from upload to result.',
  fields: (t) => ({
    id: t.exposeID('id'),
    status: t.field({ type: ImportStatusEnum, resolve: (record) => record.status }),
    fileName: t.exposeString('fileName'),
    byteSize: t.exposeInt('byteSize'),
    source: t.field({ type: ImportSourceEnum, nullable: true, resolve: (record) => record.source }),
    rowCount: t.exposeInt('rowCount', { nullable: true }),
    columns: t.field({
      type: [ImportColumnType],
      resolve: (record) =>
        (record.columns ?? []).map((column, index) => ({
          ...column,
          field: record.mapping?.[index] ?? null,
        })),
    }),
    options: t.field({
      type: ImportOptionsType,
      nullable: true,
      resolve: (record) => record.options,
    }),
    counts: t.field({ type: ImportCountsType, nullable: true, resolve: (record) => record.counts }),
    issues: t.field({ type: [ImportIssueType], resolve: (record) => record.issues }),
    issueCount: t.exposeInt('issueCount'),
    jobId: t.exposeID('jobId', { nullable: true }),
    createdAt: t.field({ type: 'DateTime', resolve: (record) => record.createdAt }),
  }),
});

const ImportUploadType = builder.objectRef<ImportUpload>('ProductImportUpload').implement({
  description: 'A signed form: POST its fields, then the file as `file`, to `url`.',
  fields: (t) => ({
    productImport: t.field({ type: ProductImportType, resolve: (upload) => upload.productImport }),
    url: t.string({ resolve: (upload) => upload.form.url }),
    fields: t.field({
      type: [UploadFieldType],
      resolve: (upload) => listUploadFields(upload.form),
    }),
  }),
});

const ImportUploadInputType = builder.inputType('ProductImportUploadInput', {
  fields: (t) => ({
    fileName: t.string({ required: true }),
    byteSize: t.int({ required: true }),
  }),
});

const ImportOptionsInputType = builder.inputType('ImportOptionsInput', {
  fields: (t) => ({
    updateExisting: t.boolean({ required: true }),
    asDraft: t.boolean({ required: true }),
    locationId: t.id(),
  }),
});

/**
 * Registers the imports module's types and fields on the shared builder.
 *
 * @returns Nothing; the schema is built once by `createGraphqlSchema`.
 * @see createGraphqlSchema - where it is called.
 */
export function registerImportGraphql(): void {
  builder.queryFields((t) => ({
    productImport: t.field({
      type: ProductImportType,
      authScopes: requireStoreArea('products', 'view'),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return findProductImport(signedIn.database, signedIn.viewer.userId, storeId, id).catch(
          rethrowAsGraphqlError,
        );
      },
    }),
  }));
  builder.mutationFields((t) => ({
    requestProductImportUpload: t.field({
      type: ImportUploadType,
      description: 'Starts an import: a signed form for a .csv or .xlsx file, valid 10 minutes.',
      authScopes: requireStoreArea('products', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: ImportUploadInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) => {
        const signedIn = requireViewer(context);
        return requestProductImportUpload(
          signedIn.database,
          context.media.storage,
          signedIn.viewer.userId,
          storeId,
          input,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    scanProductImport: t.field({
      type: ProductImportType,
      description: 'Reads the uploaded file: its source, columns, samples and a suggested mapping.',
      authScopes: requireStoreArea('products', 'edit'),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        return scanProductImport(
          signedIn.database,
          context.media.storage,
          signedIn.viewer.userId,
          storeId,
          id,
        ).catch(rethrowAsGraphqlError);
      },
    }),
    checkProductImport: t.field({
      type: ProductImportType,
      description: 'Previews an import with a mapping and options; nothing is created.',
      authScopes: requireStoreArea('products', 'edit'),
      args: {
        storeId: t.arg.id({ required: true }),
        id: t.arg.id({ required: true }),
        mapping: t.arg({ type: [ImportFieldEnum], required: { list: true, items: false } }),
        options: t.arg({ type: ImportOptionsInputType, required: true }),
      },
      resolve: (_root, { storeId, id, mapping, options }, context) => {
        const signedIn = requireViewer(context);
        return checkProductImport(
          signedIn.database,
          context.media.storage,
          signedIn.viewer.userId,
          storeId,
          id,
          {
            mapping: mapping.map((field) => field ?? null),
            options: { ...removeNullFields(options), locationId: options.locationId ?? null },
          },
        ).catch(rethrowAsGraphqlError);
      },
    }),
    startProductImport: t.field({
      type: ProductImportType,
      description: 'Starts a previewed import as a background job.',
      authScopes: requireStoreArea('products', 'edit'),
      args: { storeId: t.arg.id({ required: true }), id: t.arg.id({ required: true }) },
      resolve: async (_root, { storeId, id }, context) => {
        const signedIn = requireViewer(context);
        const started = await startProductImport(
          signedIn.database,
          context.jobs,
          signedIn.viewer.userId,
          storeId,
          id,
        ).catch(rethrowAsGraphqlError);
        // The worker already has the job, so the start is recorded after it, not in its
        // transaction (the worker must see the import committed). A job that could not start
        // leaves the import previewed and records nothing.
        return runStoreAudited(
          context,
          storeId,
          () => Promise.resolve(started),
          (record) =>
            record.status === 'importing'
              ? {
                  action: 'product.importStarted',
                  details: { fileName: record.fileName, count: record.counts?.products ?? 0 },
                }
              : null,
        );
      },
    }),
  }));
}
