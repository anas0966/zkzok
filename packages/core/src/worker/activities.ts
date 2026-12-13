/**
 * The activities of the background worker (P2-09, ADR-0019): each opens the context of the
 * store the workflow was started for, and calls the modules' services. They may run more
 * than once (Temporal retries), so each is safe to repeat: deleting what is gone is no error.
 * @module worker
 */
import { runInTenantContext, type DatabaseClient } from '@zkzok/db';
import { listUsedMediaIds } from '../modules/catalog/index.ts';
import {
  markJobRunning,
  recordJobOutcome,
  updateJobProgress,
  type JobOutcome,
  type JobTenant,
} from '../modules/jobs/index.ts';
import {
  countImportProducts,
  markProductImportFinished,
  runProductImportBatch,
  type ImportBatchCounts,
  type ImportEnding,
} from '../modules/imports/index.ts';
import {
  deleteMediaRecords,
  type MediaAsset,
  type MediaStorage,
  type RemoteFetchOptions,
} from '../modules/media/index.ts';

/** What the activities need: the database (app role, RLS applies) and object storage. */
export interface JobActivityDependencies {
  readonly database: DatabaseClient;
  readonly storage: MediaStorage;
  /** How imports fetch images (tests allow a local server). */
  readonly imageFetch?: RemoteFetchOptions;
}

/** The counts an image cleanup reports. */
export interface MediaCleanupCounts {
  readonly deleted: number;
  /** Released images that a product or collection still uses. */
  readonly kept: number;
}

/** The activities, as the workflows call them. */
export interface JobActivities {
  deletePendingMedia(tenant: JobTenant, mediaId: string): Promise<number>;
  startJob(tenant: JobTenant, jobId: string): Promise<boolean>;
  deleteUnusedMedia(
    tenant: JobTenant,
    jobId: string,
    mediaIds: readonly string[],
  ): Promise<MediaCleanupCounts>;
  recordOutcome(tenant: JobTenant, jobId: string, outcome: JobOutcome): Promise<void>;
  countImport(tenant: JobTenant, importId: string): Promise<number>;
  importBatch(
    tenant: JobTenant,
    jobId: string,
    importId: string,
    offset: number,
    limit: number,
  ): Promise<ImportBatchCounts>;
  finishImport(tenant: JobTenant, importId: string, ending: ImportEnding): Promise<void>;
}

/**
 * Deletes stored files once their records are gone (a missing file is no error).
 *
 * @param storage - Where files are stored.
 * @param assets - The deleted records.
 * @returns Resolves once every file is deleted.
 */
async function deleteStoredFiles(
  storage: MediaStorage,
  assets: readonly MediaAsset[],
): Promise<void> {
  await Promise.all(assets.map((asset) => storage.deleteObject(asset.storageKey)));
}

/**
 * Creates the worker's activities over the database and storage.
 *
 * @param dependencies - Database and storage.
 * @returns The activities, by name.
 * @see createJobWorker - registers them.
 */
export function createJobActivities(dependencies: JobActivityDependencies): JobActivities {
  const { database, storage, imageFetch } = dependencies;
  const importContext = (tenant: JobTenant) => ({
    client: database,
    storage,
    tenant,
    ...(imageFetch ? { imageFetch } : {}),
  });
  return {
    /**
     * Deletes an upload that is still pending (a confirmed one stays).
     *
     * @param tenant - The store's context.
     * @param mediaId - The upload.
     * @returns How many were deleted (0 or 1).
     */
    async deletePendingMedia(tenant, mediaId) {
      const deleted = await runInTenantContext(database, tenant, (tx) =>
        deleteMediaRecords(tx, [mediaId], { status: 'pending' }),
      );
      await deleteStoredFiles(storage, deleted);
      return deleted.length;
    },
    /**
     * Marks a job running.
     *
     * @param tenant - The store's context.
     * @param jobId - The job.
     * @returns False when it already finished (nothing left to do).
     */
    async startJob(tenant, jobId) {
      return (await markJobRunning(database, tenant, jobId)) !== null;
    },
    /**
     * Deletes the released images nothing uses any more, then their files.
     *
     * @param tenant - The store's context.
     * @param jobId - The job, for its progress.
     * @param mediaIds - The released images.
     * @returns How many were deleted and kept.
     */
    async deleteUnusedMedia(tenant, jobId, mediaIds) {
      const deleted = await runInTenantContext(database, tenant, async (tx) => {
        const used = await listUsedMediaIds(tx, mediaIds);
        return deleteMediaRecords(
          tx,
          mediaIds.filter((id) => !used.has(id)),
        );
      });
      await deleteStoredFiles(storage, deleted);
      await updateJobProgress(database, tenant, jobId, mediaIds.length);
      return { deleted: deleted.length, kept: mediaIds.length - deleted.length };
    },
    /**
     * Records how a job ended.
     *
     * @param tenant - The store's context.
     * @param jobId - The job.
     * @param outcome - Succeeded, failed or cancelled.
     * @returns Resolves once recorded.
     */
    async recordOutcome(tenant, jobId, outcome) {
      await recordJobOutcome(database, tenant, jobId, outcome);
    },
    /**
     * Counts the products an import's file plans.
     *
     * @param tenant - The store's context.
     * @param importId - The import.
     * @returns How many planned products.
     */
    async countImport(tenant, importId) {
      return countImportProducts(importContext(tenant), importId);
    },
    /**
     * Imports one batch of products.
     *
     * @param tenant - The store's context.
     * @param jobId - The job, for its progress.
     * @param importId - The import.
     * @param offset - The first product's index.
     * @param limit - How many.
     * @returns What the batch created, updated and failed.
     */
    async importBatch(tenant, jobId, importId, offset, limit) {
      return runProductImportBatch(importContext(tenant), jobId, importId, { offset, limit });
    },
    /**
     * Marks an import finished and records how it ended.
     *
     * @param tenant - The store's context.
     * @param importId - The import.
     * @param ending - The job's status and counts.
     * @returns Resolves once recorded.
     */
    async finishImport(tenant, importId, ending) {
      await markProductImportFinished(importContext(tenant), importId, ending);
    },
  };
}
