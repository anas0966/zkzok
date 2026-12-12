// The jobs module (docs/tasks/P2-09-background-jobs.md): starting a store's job (recorded,
// handed to the worker, or failed when it cannot be reached), reading and cancelling it with
// the area's permission, the worker's progress and outcome, and the catalog and media pieces
// the image cleanup uses.
import { runInTenantContext } from '@zkzok/db';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createProduct,
  deleteProducts,
  listUsedMediaIds,
  setProductMedia,
} from '../src/modules/catalog/index.ts';
import {
  JobError,
  cancelBackgroundJob,
  findBackgroundJob,
  listBackgroundJobs,
  markJobRunning,
  recordJobOutcome,
  scheduleMediaExpiry,
  startMediaCleanup,
  startStoreJob,
  updateJobProgress,
  type JobTenant,
} from '../src/modules/jobs/index.ts';
import {
  confirmMediaUpload,
  deleteMediaRecords,
  requestMediaUpload,
} from '../src/modules/media/index.ts';
import { fakeJobs } from './jobs-harness.ts';
import { createPng, storage, uploadWithForm } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

// The error a jobs call throws.
async function catchJobError(work: Promise<unknown>): Promise<JobError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof JobError) return error;
    throw error;
  }
  throw new Error('expected a JobError');
}

// Uploads a real image to the store and confirms it.
async function uploadReadyImage(owner: string, storeId: string): Promise<string> {
  const png = createPng(8, 8);
  const { media, form } = await requestMediaUpload(client, storage, owner, storeId, {
    fileName: 'shirt.png',
    contentType: 'image/png',
    byteSize: png.byteLength,
  });
  await uploadWithForm(form, new Uint8Array(png), 'image/png');
  await confirmMediaUpload(client, storage, owner, storeId, media.id);
  return media.id;
}

beforeEach(() => {
  fakeJobs.started = [];
  fakeJobs.cancelled = [];
  fakeJobs.unavailable = false;
});

describe('store jobs', () => {
  it('records a job, hands it to the worker, and follows it to the end', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const mediaId = crypto.randomUUID();
    const job = await startStoreJob(client, fakeJobs, owner, storeId, {
      kind: 'media_cleanup',
      mediaIds: [mediaId, mediaId],
    });
    expect(job).toMatchObject({
      kind: 'media_cleanup',
      status: 'queued',
      progressTotal: 1,
      workflowId: `job-${job.id}`,
    });
    const tenant: JobTenant = { userId: owner, accountId, storeId };
    expect(fakeJobs.started).toEqual([
      {
        workflow: 'removeReleasedMedia',
        input: { tenant, jobId: job.id, mediaIds: [mediaId] },
        workflowId: `job-${job.id}`,
      },
    ]);

    expect(await markJobRunning(client, tenant, job.id)).toMatchObject({ status: 'running' });
    await updateJobProgress(client, tenant, job.id, 1);
    const done = await recordJobOutcome(client, tenant, job.id, {
      status: 'succeeded',
      result: { deleted: 1 },
    });
    expect(done).toMatchObject({ status: 'succeeded', progressDone: 1, result: { deleted: 1 } });
    expect(done.finishedAt).not.toBeNull();
    // The first outcome stays: a late retry neither reopens nor changes it.
    expect(await markJobRunning(client, tenant, job.id)).toBeNull();
    expect(
      await recordJobOutcome(client, tenant, job.id, { status: 'failed', error: 'late' }),
    ).toMatchObject({ status: 'succeeded', error: null });

    expect(await findBackgroundJob(client, owner, storeId, job.id)).toMatchObject({
      status: 'succeeded',
    });
    expect((await listBackgroundJobs(client, owner, storeId)).map((row) => row.id)).toEqual([
      job.id,
    ]);
    const finished = await catchJobError(
      cancelBackgroundJob(client, fakeJobs, owner, storeId, job.id),
    );
    expect(finished.code).toBe('INVALID_STATE');
  });

  it('records the job as failed when the worker cannot be reached', async () => {
    const { owner, storeId } = await createCatalogStore();
    fakeJobs.unavailable = true;
    const job = await startStoreJob(client, fakeJobs, owner, storeId, {
      kind: 'media_cleanup',
      mediaIds: [crypto.randomUUID()],
    });
    expect(job).toMatchObject({ status: 'failed', error: 'unavailable', workflowId: null });
    // Scheduling an upload's expiry is best effort: it answers false, and nothing throws.
    expect(await scheduleMediaExpiry(client, fakeJobs, owner, storeId, crypto.randomUUID())).toBe(
      false,
    );
    expect(await startMediaCleanup(client, fakeJobs, owner, storeId, [])).toBeNull();
  });

  it('cancels a running job, and keeps jobs to the store and the area’s people', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const job = await startStoreJob(client, fakeJobs, owner, storeId, {
      kind: 'media_cleanup',
      mediaIds: [crypto.randomUUID()],
    });
    await cancelBackgroundJob(client, fakeJobs, owner, storeId, job.id);
    expect(fakeJobs.cancelled).toEqual([`job-${job.id}`]);

    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    expect((await findBackgroundJob(client, support, storeId, job.id)).id).toBe(job.id);
    const refused = await catchJobError(
      cancelBackgroundJob(client, fakeJobs, support, storeId, job.id),
    );
    expect(refused.code).toBe('FORBIDDEN');
    const accountant = await addMemberWithRole(owner, accountId, storeId, 'accountant');
    expect((await catchJobError(findBackgroundJob(client, accountant, storeId, job.id))).code).toBe(
      'FORBIDDEN',
    );

    // Another store of the same owner does not see it.
    const other = await createCatalogStore(owner, accountId);
    expect(
      (await catchJobError(findBackgroundJob(client, owner, other.storeId, job.id))).code,
    ).toBe('NOT_FOUND');
    expect(await listBackgroundJobs(client, owner, other.storeId)).toEqual([]);
    const invalid = await catchJobError(
      startStoreJob(client, fakeJobs, owner, storeId, { kind: 'media_cleanup', mediaIds: [] }),
    );
    expect([invalid.code, invalid.field]).toEqual(['VALIDATION', 'mediaIds']);
  });
});

describe('what the image cleanup uses', () => {
  it('reports released images, tells which are still used, and deletes records', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const [shared, own] = await Promise.all([
      uploadReadyImage(owner, storeId),
      uploadReadyImage(owner, storeId),
    ]);
    const product = (title: string) =>
      createProduct(client, owner, storeId, { title, variants: [{ priceMinor: 1_000 }] });
    const [first, second] = await Promise.all([product('First'), product('Second')]);
    await setProductMedia(client, owner, storeId, first.product.id, [
      { mediaId: shared, alt: '' },
      { mediaId: own, alt: '' },
    ]);
    await setProductMedia(client, owner, storeId, second.product.id, [
      { mediaId: shared, alt: '' },
    ]);

    const deletion = await deleteProducts(client, owner, storeId, [first.product.id]);
    expect(deletion.deleted).toBe(1);
    expect([...deletion.releasedMediaIds].sort()).toEqual([own, shared].sort());

    const context = { userId: owner, accountId, storeId };
    const used = await runInTenantContext(client, context, (tx) =>
      listUsedMediaIds(tx, deletion.releasedMediaIds),
    );
    expect([...used]).toEqual([shared]);

    const pending = await requestMediaUpload(client, storage, owner, storeId, {
      fileName: 'later.png',
      contentType: 'image/png',
      byteSize: 100,
    });
    // Only a pending record goes when the status is given.
    const removed = await runInTenantContext(client, context, (tx) =>
      deleteMediaRecords(tx, [pending.media.id, own], { status: 'pending' }),
    );
    expect(removed.map((row) => row.id)).toEqual([pending.media.id]);
    const unused = await runInTenantContext(client, context, (tx) => deleteMediaRecords(tx, [own]));
    expect(unused.map((row) => row.storageKey)).toEqual([`stores/${storeId}/media/${own}`]);
  });
});
