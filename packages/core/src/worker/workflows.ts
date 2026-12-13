/**
 * The background workflows (P2-09, ADR-0019). Workflow code must be deterministic: it imports
 * only `@temporalio/workflow`, types, and dependency-free rules (the import batch size), and
 * reaches the database and storage only through activities. Temporal bundles this file for the worker.
 * @module worker
 */
import { CancellationScope, isCancellation, proxyActivities, sleep } from '@temporalio/workflow';
import { IMPORT_LIMITS } from '../modules/imports/rules.ts';
import type {
  RemoveExpiredUploadInput,
  RemoveReleasedMediaInput,
  RunProductImportInput,
} from '../modules/jobs/index.ts';
import type { JobActivities } from './activities.ts';

/** The activities, each tried up to five times, a minute per try. */
const activities = proxyActivities<JobActivities>({
  startToCloseTimeout: '1 minute',
  retry: { maximumAttempts: 5, initialInterval: '1 second', backoffCoefficient: 2 },
});

/** An import batch may fetch many images: half an hour, tried up to three times. */
const importActivities = proxyActivities<JobActivities>({
  startToCloseTimeout: '30 minutes',
  retry: { maximumAttempts: 3, initialInterval: '5 seconds', backoffCoefficient: 2 },
});

/**
 * Imports a file's products a batch at a time, then records the outcome: succeeded with the
 * products created, updated and failed; failed; or cancelled (products already imported stay).
 *
 * @param input - The store's context, the job, and the import.
 * @returns Resolves once the outcome is recorded.
 * @throws The cancellation, once recorded, so Temporal shows the workflow cancelled.
 */
export async function runProductImport(input: RunProductImportInput): Promise<void> {
  const totals = { created: 0, updated: 0, failed: 0 };
  try {
    if (!(await activities.startJob(input.tenant, input.jobId))) return;
    const total = await activities.countImport(input.tenant, input.importId);
    for (let offset = 0; offset < total; offset += IMPORT_LIMITS.batchSize) {
      const counts = await importActivities.importBatch(
        input.tenant,
        input.jobId,
        input.importId,
        offset,
        IMPORT_LIMITS.batchSize,
      );
      totals.created += counts.created;
      totals.updated += counts.updated;
      totals.failed += counts.failed;
    }
    await activities.finishImport(input.tenant, input.importId, {
      status: 'succeeded',
      ...totals,
    });
    await activities.recordOutcome(input.tenant, input.jobId, {
      status: 'succeeded',
      result: totals,
    });
  } catch (error) {
    const cancelled = isCancellation(error);
    await CancellationScope.nonCancellable(async () => {
      await activities.finishImport(input.tenant, input.importId, {
        status: cancelled ? 'cancelled' : 'failed',
        ...totals,
      });
      await activities.recordOutcome(
        input.tenant,
        input.jobId,
        cancelled ? { status: 'cancelled' } : { status: 'failed', error: 'activity_failed' },
      );
    });
    if (cancelled) throw error;
  }
}

/**
 * Waits until an upload's time is up, then deletes it if it is still pending.
 *
 * @param input - The store's context, the upload, and how long to wait.
 * @returns Resolves once checked.
 */
export async function removeExpiredUpload(input: RemoveExpiredUploadInput): Promise<void> {
  await sleep(input.afterMs);
  await activities.deletePendingMedia(input.tenant, input.mediaId);
}

/**
 * Deletes the images deleted products or collections released, unless still used, and
 * records the job's outcome: succeeded with counts, failed, or cancelled.
 *
 * @param input - The store's context, the job, and the images.
 * @returns Resolves once the outcome is recorded.
 * @throws The cancellation, once recorded, so Temporal shows the workflow cancelled.
 */
export async function removeReleasedMedia(input: RemoveReleasedMediaInput): Promise<void> {
  try {
    if (!(await activities.startJob(input.tenant, input.jobId))) return;
    const counts = await activities.deleteUnusedMedia(input.tenant, input.jobId, input.mediaIds);
    await activities.recordOutcome(input.tenant, input.jobId, {
      status: 'succeeded',
      result: { ...counts },
    });
  } catch (error) {
    const cancelled = isCancellation(error);
    await CancellationScope.nonCancellable(() =>
      activities.recordOutcome(
        input.tenant,
        input.jobId,
        cancelled ? { status: 'cancelled' } : { status: 'failed', error: 'activity_failed' },
      ),
    );
    if (cancelled) throw error;
  }
}
