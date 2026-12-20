/**
 * Services of the imports module (P2-10): ask to upload a file (a signed form, like images),
 * read it and suggest a mapping, preview what an import would do (nothing is saved), start
 * it as a background job (P2-09), and read an import back. Each checks `products: edit`
 * (view to read) and runs in the store's context.
 * @module imports
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { findVariantsBySku } from '../catalog/index.ts';
import { listStoreStockLocations } from '../inventory/index.ts';
import { startStoreJob, type JobStarter } from '../jobs/index.ts';
import type { MediaStorage, UploadForm } from '../media/index.ts';
import type { StoreCurrency } from '../stores/index.ts';
import { ImportError, requireImportAccess } from './access.ts';
import { detectImportSource, suggestImportMapping } from './detect.ts';
import {
  countImportActions,
  planImportActions,
  planProductImport,
  type ImportMapping,
  type ImportPlan,
} from './plan.ts';
import {
  IMPORT_FIELDS,
  IMPORT_FILE_TYPES,
  IMPORT_LIMITS,
  readImportFileType,
  type ImportStatus,
} from './rules.ts';
import { productImports, type ImportOptions } from './schema.ts';
import { readImportTable, type ImportTable } from './table.ts';

export type ProductImport = typeof productImports.$inferSelect;

/** An upload the browser may now send, with the import it belongs to. */
export interface ImportUpload {
  readonly productImport: ProductImport;
  readonly form: UploadForm;
}

/** What the person chooses before the preview. */
export interface ImportChoices {
  readonly mapping: ImportMapping;
  readonly options: ImportOptions;
}

/** How long an upload form stays valid, in seconds. */
const UPLOAD_TTL_SECONDS = 600;

const UPLOAD_INPUT = z.object({
  fileName: z.string().trim().min(1).max(IMPORT_LIMITS.fileNameLength),
  byteSize: z.number().int().min(1).max(IMPORT_LIMITS.maxBytes),
});
export type ImportUploadInput = z.input<typeof UPLOAD_INPUT>;

const CHOICES_INPUT = z.object({
  mapping: z.array(z.enum(IMPORT_FIELDS).nullable()).max(IMPORT_LIMITS.maxColumns),
  options: z.object({
    updateExisting: z.boolean(),
    asDraft: z.boolean(),
    locationId: z.uuid().nullable(),
  }),
});
export type ImportChoicesInput = z.input<typeof CHOICES_INPUT>;

/**
 * Reads one of the store's imports, or refuses.
 *
 * @param tx - The store's transaction.
 * @param importId - The import.
 * @returns The import.
 * @throws ImportError `NOT_FOUND`.
 */
async function requireProductImport(
  tx: TenantTransaction,
  importId: string,
): Promise<ProductImport> {
  const [found] = z.uuid().safeParse(importId).success
    ? await tx.select().from(productImports).where(eq(productImports.id, importId))
    : [];
  if (!found) throw new ImportError('NOT_FOUND');
  return found;
}

/**
 * Refuses a change to an import that already started.
 *
 * @param record - The import.
 * @param allowed - The statuses that may change.
 * @throws ImportError `INVALID_STATE`.
 */
function assertImportStatus(record: ProductImport, allowed: readonly ImportStatus[]): void {
  if (!allowed.includes(record.status)) throw new ImportError('INVALID_STATE');
}

/**
 * Reads one of the store's imports for a change: the person must edit the store's products,
 * and the import must be in one of the given statuses.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param importId - The import.
 * @param allowed - The statuses it may be in.
 * @returns The store's tenant context and the import.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`.
 * @see requireProductImport - the read.
 * @see assertImportStatus - the status check.
 */
async function readEditableImport(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  importId: string,
  allowed: readonly ImportStatus[],
) {
  const scope = await requireImportAccess(client, userId, storeId, 'edit');
  const record = await runInTenantContext(client, scope.context, (tx) =>
    requireProductImport(tx, importId),
  );
  assertImportStatus(record, allowed);
  return { scope, record };
}

/**
 * Reads an import's stored file into a table, checking its stored size.
 *
 * @param storage - Where files are stored.
 * @param record - The import.
 * @returns The table.
 * @throws ImportError `INVALID_FILE` (`not_uploaded`, `too_large`, or what reading found).
 */
export async function readStoredImportTable(
  storage: MediaStorage,
  record: ProductImport,
): Promise<ImportTable> {
  const stored = await storage.readObjectInfo(record.storageKey);
  if (!stored) throw new ImportError('INVALID_FILE', 'not_uploaded');
  if (stored.byteSize > IMPORT_LIMITS.maxBytes) throw new ImportError('INVALID_FILE', 'too_large');
  const bytes = await storage.readObjectStart(record.storageKey, stored.byteSize);
  return readImportTable(bytes, record.fileType);
}

/**
 * Plans an import's file with its saved mapping and options.
 *
 * @param table - The file.
 * @param record - The import (mapped).
 * @param currency - The store's currency.
 * @returns The plan.
 */
export function planStoredImport(
  table: ImportTable,
  record: ProductImport,
  currency: StoreCurrency,
): ImportPlan {
  return planProductImport(table, record.mapping ?? [], {
    currency,
    asDraft: record.options?.asDraft ?? true,
  });
}

/**
 * Starts an import: records it and signs a form that lets the browser upload exactly that
 * file (a `.csv` or `.xlsx`, at most its declared size) for 10 minutes.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who imports (needs products: edit).
 * @param storeId - The store.
 * @param input - The file's name and size.
 * @returns The import and its upload form.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`fileName`, `byteSize`).
 * @see scanProductImport - the step after the upload.
 */
export async function requestProductImportUpload(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  input: ImportUploadInput,
): Promise<ImportUpload> {
  const scope = await requireImportAccess(client, userId, storeId, 'edit');
  const parsed = parseServiceInput(
    UPLOAD_INPUT,
    input,
    (field) => new ImportError('VALIDATION', field),
  );
  const fileType = readImportFileType(parsed.fileName);
  if (!fileType) throw new ImportError('VALIDATION', 'fileName');
  const productImport = await runInTenantContext(client, scope.context, async (tx) => {
    const [generated] = await tx.execute<{ id: string }>(sql`select uuidv7()::text as id`);
    const id = generated?.id ?? '';
    const [row] = await tx
      .insert(productImports)
      .values({
        id,
        storeId,
        fileName: parsed.fileName,
        fileType,
        storageKey: `stores/${storeId}/imports/${id}`,
        byteSize: parsed.byteSize,
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error('Import was not recorded.');
    return row;
  });
  const form = await storage.createUploadForm({
    key: productImport.storageKey,
    contentType: IMPORT_FILE_TYPES[fileType],
    maxBytes: productImport.byteSize,
    expiresInSeconds: UPLOAD_TTL_SECONDS,
  });
  return { productImport, form };
}

/**
 * Reads an uploaded file: recognises whose export it is, keeps each column's header and first
 * values, and suggests a field for each column.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who imports (needs products: edit).
 * @param storeId - The store.
 * @param importId - The import.
 * @returns The import, analyzed.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`, `INVALID_FILE`.
 * @see suggestImportMapping - the suggestion.
 */
export async function scanProductImport(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  importId: string,
): Promise<ProductImport> {
  const { scope, record } = await readEditableImport(client, userId, storeId, importId, [
    'uploaded',
    'analyzed',
    'previewed',
  ]);
  const table = await readStoredImportTable(storage, record);
  const source = detectImportSource(table.headers);
  const stored = await storage.readObjectInfo(record.storageKey);
  const [analyzed] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(productImports)
      .set({
        status: 'analyzed',
        byteSize: stored?.byteSize ?? record.byteSize,
        source,
        rowCount: table.rows.length,
        columns: table.headers.map((name, column) => ({
          name,
          samples: table.rows
            .map((row) => row[column] ?? '')
            .filter(Boolean)
            .slice(0, IMPORT_LIMITS.samples)
            .map((value) => value.slice(0, 120)),
        })),
        mapping: suggestImportMapping(table.headers, source),
        counts: null,
        issues: [],
        issueCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(productImports.id, record.id))
      .returning(),
  );
  if (!analyzed) throw new ImportError('NOT_FOUND');
  return analyzed;
}

/**
 * Previews an import with a mapping and options: plans the file, matches SKUs already in the
 * store, and saves the counts and problems. Nothing is created.
 *
 * @param client - The database client.
 * @param storage - Where files are stored.
 * @param userId - Who imports (needs products: edit).
 * @param storeId - The store.
 * @param importId - The import (analyzed).
 * @param input - One field per column, and the options.
 * @returns The import, previewed.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`, `INVALID_FILE`,
 *   `VALIDATION` (`mapping` wrong length or a field twice, `options.locationId` not the store's).
 * @see planProductImport - the plan.
 */
export async function checkProductImport(
  client: DatabaseClient,
  storage: MediaStorage,
  userId: string,
  storeId: string,
  importId: string,
  input: ImportChoicesInput,
): Promise<ProductImport> {
  const scope = await requireImportAccess(client, userId, storeId, 'edit');
  const choices = parseServiceInput(
    CHOICES_INPUT,
    input,
    (field) => new ImportError('VALIDATION', field),
  );
  const record = await runInTenantContext(client, scope.context, (tx) =>
    requireProductImport(tx, importId),
  );
  assertImportStatus(record, ['analyzed', 'previewed']);
  const fields = choices.mapping.filter((field) => field !== null);
  if (
    choices.mapping.length !== (record.columns?.length ?? 0) ||
    new Set(fields).size !== fields.length
  ) {
    throw new ImportError('VALIDATION', 'mapping');
  }
  if (choices.options.locationId) {
    const locations = await listStoreStockLocations(client, userId, storeId);
    if (!locations.some((entry) => entry.location.id === choices.options.locationId)) {
      throw new ImportError('VALIDATION', 'options.locationId');
    }
  }
  const table = await readStoredImportTable(storage, record);
  const mapped = { ...record, mapping: choices.mapping, options: choices.options };
  const plan = planStoredImport(table, mapped, scope.store.defaultCurrency ?? 'USD');
  return runInTenantContext(client, scope.context, async (tx) => {
    const skus = plan.products.flatMap((product) =>
      product.variants.flatMap((variant) => (variant.sku ? [variant.sku] : [])),
    );
    const existing = new Set((await findVariantsBySku(tx, skus)).keys());
    const decision = planImportActions(plan, existing, choices.options.updateExisting);
    const issues = [...plan.issues, ...decision.issues].sort((a, b) => a.row - b.row);
    const [previewed] = await tx
      .update(productImports)
      .set({
        status: 'previewed',
        mapping: choices.mapping,
        options: choices.options,
        counts: countImportActions(plan, decision, existing),
        issues: issues.slice(0, IMPORT_LIMITS.maxIssues),
        issueCount: issues.length,
        updatedAt: new Date(),
      })
      .where(eq(productImports.id, record.id))
      .returning();
    if (!previewed) throw new ImportError('NOT_FOUND');
    return previewed;
  });
}

/**
 * Starts a previewed import as a background job. When the worker cannot be reached the job
 * is recorded as failed and the import stays previewed, so it can be started again.
 *
 * @param client - The database client.
 * @param starter - Starts workflows (Temporal).
 * @param userId - Who imports (needs products: edit).
 * @param storeId - The store.
 * @param importId - The import (previewed).
 * @returns The import with its job.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`.
 * @see startStoreJob - the job.
 */
export async function startProductImport(
  client: DatabaseClient,
  starter: JobStarter,
  userId: string,
  storeId: string,
  importId: string,
): Promise<ProductImport> {
  const { scope, record } = await readEditableImport(client, userId, storeId, importId, [
    'previewed',
  ]);
  const job = await startStoreJob(client, starter, userId, storeId, {
    kind: 'product_import',
    importId: record.id,
    total: record.counts?.products ?? 0,
  });
  const [started] = await runInTenantContext(client, scope.context, (tx) =>
    tx
      .update(productImports)
      .set({
        jobId: job.id,
        status: job.status === 'failed' ? 'previewed' : 'importing',
        updatedAt: new Date(),
      })
      .where(eq(productImports.id, record.id))
      .returning(),
  );
  if (!started) throw new ImportError('NOT_FOUND');
  return started;
}

/**
 * Reads one of the store's imports.
 *
 * @param client - The database client.
 * @param userId - Who asks (needs products: view).
 * @param storeId - The store.
 * @param importId - The import.
 * @returns The import.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function findProductImport(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  importId: string,
): Promise<ProductImport> {
  const scope = await requireImportAccess(client, userId, storeId, 'view');
  return runInTenantContext(client, scope.context, (tx) => requireProductImport(tx, importId));
}
