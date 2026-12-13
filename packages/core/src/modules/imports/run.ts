/**
 * Running an import for the worker (P2-10): products are imported a batch at a time, each
 * in the context of the person who started it (their permission is checked again). A
 * product is created, or its existing variants updated by SKU; its images are fetched from
 * their URLs, and its quantities counted at the chosen location. Each product done is
 * recorded, so a retried batch skips it; problems are added to the import's list.
 * @module imports
 */
import { runInTenantContext, runInTransaction, type DatabaseClient } from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import {
  createProduct,
  findVariantsBySku,
  setProductMedia,
  updateVariantPrices,
} from '../catalog/index.ts';
import { recordAuditEvent, type AuditActor } from '../audit/index.ts';
import { applyInventoryCount } from '../inventory/index.ts';
import { updateJobProgress, type JobTenant } from '../jobs/index.ts';
import { importMediaFromUrl, type MediaStorage, type RemoteFetchOptions } from '../media/index.ts';
import { ImportError, requireImportAccess } from './access.ts';
import { planImportActions, type ImportPlan, type PlannedProduct } from './plan.ts';
import { IMPORT_LIMITS, type ImportIssue } from './rules.ts';
import { productImports } from './schema.ts';
import { planStoredImport, readStoredImportTable, type ProductImport } from './service.ts';

/** What running an import needs: the database, storage, and how images are fetched. */
export interface ImportRunContext {
  readonly client: DatabaseClient;
  readonly storage: MediaStorage;
  readonly tenant: JobTenant;
  /** Fetch limits (and, in tests only, private addresses). */
  readonly imageFetch?: RemoteFetchOptions;
}

/** What a batch did. */
export interface ImportBatchCounts {
  readonly created: number;
  readonly updated: number;
  readonly failed: number;
}

/** A batch's plan: the import, its products, what happens to each, and existing SKUs. */
interface LoadedImport {
  readonly record: ProductImport;
  readonly plan: ImportPlan;
  readonly actions: ('create' | 'update' | 'skip')[];
  readonly variantsBySku: Map<string, string>;
}

/**
 * Reads an import and plans it again from its file (the same plan as the preview).
 *
 * @param context - Database, storage and the starter's context.
 * @param importId - The import.
 * @returns The import, its plan and what happens to each product.
 * @throws ImportError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `INVALID_STATE`, `INVALID_FILE`.
 */
async function loadImport(context: ImportRunContext, importId: string): Promise<LoadedImport> {
  const { client, storage, tenant } = context;
  const scope = await requireImportAccess(client, tenant.userId, tenant.storeId, 'edit');
  const [record] = await runInTenantContext(client, tenant, (tx) =>
    tx.select().from(productImports).where(eq(productImports.id, importId)),
  );
  if (!record) throw new ImportError('NOT_FOUND');
  if (record.status !== 'importing') throw new ImportError('INVALID_STATE');
  const table = await readStoredImportTable(storage, record);
  const plan = planStoredImport(table, record, scope.store.defaultCurrency ?? 'USD');
  const skus = plan.products.flatMap((product) =>
    product.variants.flatMap((variant) => (variant.sku ? [variant.sku] : [])),
  );
  const variantsBySku = await runInTenantContext(client, tenant, (tx) =>
    findVariantsBySku(tx, skus),
  );
  const decision = planImportActions(
    plan,
    new Set(variantsBySku.keys()),
    record.options?.updateExisting ?? false,
  );
  return { record, plan, actions: decision.actions, variantsBySku };
}

/**
 * Counts the products an import's file plans, for the batches.
 *
 * @param context - Database, storage and the starter's context.
 * @param importId - The import.
 * @returns How many planned products there are.
 * @throws ImportError as {@link loadImport}.
 */
export async function countImportProducts(
  context: ImportRunContext,
  importId: string,
): Promise<number> {
  return (await loadImport(context, importId)).plan.products.length;
}

/**
 * Creates one planned product with its images and stock; problems with images are returned.
 *
 * @param context - Database, storage and the starter's context.
 * @param record - The import.
 * @param product - The planned product.
 * @returns The problems found (images that could not be imported).
 */
async function createImportedProduct(
  context: ImportRunContext,
  record: ProductImport,
  product: PlannedProduct,
): Promise<ImportIssue[]> {
  const { client, storage, tenant } = context;
  const created = await createProduct(client, tenant.userId, tenant.storeId, {
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    status: product.status,
    vendor: product.vendor,
    productType: product.productType,
    tags: product.tags,
    options: product.options,
    variants: product.variants.map((variant) => ({
      optionValues: variant.optionValues,
      sku: variant.sku,
      barcode: variant.barcode,
      priceMinor: variant.priceMinor,
      compareAtPriceMinor: variant.compareAtPriceMinor,
      costMinor: variant.costMinor,
      weightGrams: variant.weightGrams,
    })),
  });
  const issues: ImportIssue[] = [];
  const mediaIds: string[] = [];
  for (const { url, row } of product.images) {
    try {
      const image = await importMediaFromUrl(
        client,
        storage,
        tenant.userId,
        tenant.storeId,
        url,
        context.imageFetch,
      );
      mediaIds.push(image.id);
    } catch {
      issues.push({
        row,
        code: 'image_failed',
        value: url.slice(0, 80),
        skipped: false,
      });
    }
  }
  if (mediaIds.length > 0) {
    await setProductMedia(
      client,
      tenant.userId,
      tenant.storeId,
      created.product.id,
      mediaIds.map((mediaId) => ({ mediaId, alt: '' })),
    );
  }
  const locationId = record.options?.locationId;
  if (locationId) {
    for (const variant of product.variants) {
      if (variant.quantity === null) continue;
      const saved = created.variants.find(
        (candidate) =>
          candidate.optionValues.join('\u0000') === variant.optionValues.join('\u0000'),
      );
      if (!saved) continue;
      await applyInventoryCount(client, tenant.userId, tenant.storeId, {
        locationId,
        variantId: saved.id,
        onHand: variant.quantity,
        reason: 'received',
        note: `Import ${record.fileName}`.slice(0, 500),
      });
    }
  }
  return issues;
}

/**
 * Updates an existing product's variants matched by SKU: their amounts and stock.
 *
 * @param context - Database, storage and the starter's context.
 * @param record - The import.
 * @param product - The planned product.
 * @param variantsBySku - The store's variant id of each SKU.
 * @returns Resolves once updated.
 */
async function updateImportedProduct(
  context: ImportRunContext,
  record: ProductImport,
  product: PlannedProduct,
  variantsBySku: ReadonlyMap<string, string>,
): Promise<void> {
  const { client, tenant } = context;
  const matched = product.variants.flatMap((variant) => {
    const variantId = variant.sku ? variantsBySku.get(variant.sku) : undefined;
    return variantId ? [{ variant, variantId }] : [];
  });
  await updateVariantPrices(
    client,
    tenant.userId,
    tenant.storeId,
    matched.map(({ variant, variantId }) => ({
      variantId,
      priceMinor: variant.priceMinor,
      compareAtPriceMinor: variant.compareAtPriceMinor,
      costMinor: variant.costMinor,
    })),
  );
  const locationId = record.options?.locationId;
  if (!locationId) return;
  for (const { variant, variantId } of matched) {
    if (variant.quantity === null) continue;
    await applyInventoryCount(client, tenant.userId, tenant.storeId, {
      locationId,
      variantId,
      onHand: variant.quantity,
      reason: 'count',
      note: `Import ${record.fileName}`.slice(0, 500),
    });
  }
}

/**
 * Records a product as done, with any problems, on the import (kept to the issue limit).
 *
 * @param context - Database and the starter's context.
 * @param importId - The import.
 * @param index - The product's index in the plan.
 * @param issues - Problems found while importing it.
 * @returns How many products are done now.
 */
async function recordImportedProduct(
  context: ImportRunContext,
  importId: string,
  index: number,
  issues: readonly ImportIssue[],
): Promise<number> {
  const [row] = await runInTenantContext(context.client, context.tenant, (tx) =>
    tx
      .update(productImports)
      .set({
        doneProducts: sql`${productImports.doneProducts} || ${JSON.stringify([index])}::jsonb`,
        issues: sql`(select coalesce(jsonb_agg(item), '[]'::jsonb) from (select item from jsonb_array_elements(${productImports.issues} || ${JSON.stringify(issues)}::jsonb) as item limit ${IMPORT_LIMITS.maxIssues}) as kept)`,
        issueCount: sql`${productImports.issueCount} + ${issues.length}`,
        updatedAt: new Date(),
      })
      .where(eq(productImports.id, importId))
      .returning({ done: productImports.doneProducts }),
  );
  return row?.done.length ?? 0;
}

/**
 * Imports one batch of an import's planned products (those not done yet), records each, and
 * reports the job's progress.
 *
 * @param context - Database, storage and the starter's context.
 * @param jobId - The job, for its progress.
 * @param importId - The import.
 * @param range - Which planned products.
 * @param range.offset - The first product's index.
 * @param range.limit - How many.
 * @returns What the batch created, updated and failed to import.
 * @throws ImportError as {@link loadImport}.
 */
export async function runProductImportBatch(
  context: ImportRunContext,
  jobId: string,
  importId: string,
  range: { readonly offset: number; readonly limit: number },
): Promise<ImportBatchCounts> {
  const loaded = await loadImport(context, importId);
  const done = new Set(loaded.record.doneProducts);
  let created = 0;
  let updated = 0;
  let failed = 0;
  let progress = done.size;
  const products = loaded.plan.products.slice(range.offset, range.offset + range.limit);
  for (const product of products) {
    if (done.has(product.index)) continue;
    const action = loaded.actions[product.index] ?? 'skip';
    let issues: ImportIssue[] = [];
    try {
      if (action === 'create') {
        issues = await createImportedProduct(context, loaded.record, product);
        created += 1;
      } else if (action === 'update') {
        await updateImportedProduct(context, loaded.record, product, loaded.variantsBySku);
        updated += 1;
      }
    } catch {
      failed += 1;
      issues = [
        { row: product.row, code: 'failed', value: product.title.slice(0, 80), skipped: true },
      ];
    }
    progress = await recordImportedProduct(context, importId, product.index, issues);
  }
  await updateJobProgress(context.client, context.tenant, jobId, progress);
  return { created, updated, failed };
}

/** How an import ended, for its audit event: the job's status and what it did. */
export interface ImportEnding extends ImportBatchCounts {
  readonly status: 'succeeded' | 'failed' | 'cancelled';
}

/** The platform as the actor of a worker's event (screen 86 shows "System"). */
const WORKER_ACTOR: AuditActor = {
  type: 'system',
  userId: null,
  name: '',
  source: 'system',
  ipMasked: null,
};

/**
 * Marks an import finished and records how it ended in the audit log, in one transaction
 * (P2-11: by "System", tagged with the store). Its job records the outcome separately.
 *
 * @param context - Database and the starter's context.
 * @param importId - The import.
 * @param ending - The job's status and the products created, updated and failed.
 * @returns Resolves once recorded.
 * @see recordAuditEvent - the event.
 */
export async function markProductImportFinished(
  context: ImportRunContext,
  importId: string,
  ending: ImportEnding,
): Promise<void> {
  const { tenant } = context;
  await runInTransaction(context.client, async (client) => {
    const [record] = await runInTenantContext(client, tenant, (tx) =>
      tx
        .update(productImports)
        .set({ status: 'finished', updatedAt: new Date() })
        .where(eq(productImports.id, importId))
        .returning({ fileName: productImports.fileName }),
    );
    if (!record) return;
    await recordAuditEvent(client, WORKER_ACTOR, {
      accountId: tenant.accountId,
      storeIds: [tenant.storeId],
      action: 'product.importFinished',
      details: { fileName: record.fileName, ...ending },
    });
  });
}
