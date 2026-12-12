// The background worker against the real Temporal development server (docs/tasks/
// P2-09-background-jobs.md): an expired upload is deleted only while still pending, a cleanup
// job deletes released images nothing uses and records its counts, and a cancelled job ends
// cancelled. Each run uses its own task queue, so runs never take each other's work.
import { randomUUID } from 'node:crypto';
import { Client, Connection } from '@temporalio/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProduct, deleteProducts, setProductMedia } from '../src/modules/catalog/index.ts';
import {
  cancelBackgroundJob,
  createTemporalJobStarter,
  findBackgroundJob,
  readTemporalConfig,
  startStoreJob,
  type TemporalConfig,
} from '../src/modules/jobs/index.ts';
import { confirmMediaUpload, requestMediaUpload } from '../src/modules/media/index.ts';
import { createJobWorker, type JobWorker } from '../src/worker/index.ts';
import { createPng, storage, uploadWithForm } from './media-harness.ts';
import { client as database, createCatalogStore } from './store-harness.ts';

// Bundling the workflows takes a few seconds.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const config: TemporalConfig = {
  ...readTemporalConfig(process.env),
  taskQueue: `${process.env['TEST_TEMPORAL_TASK_QUEUE'] ?? 'zkzok-test'}-${randomUUID()}`,
};
const starter = createTemporalJobStarter(config);
let temporal: Client;
let running: JobWorker;
let stopped: Promise<void>;

beforeAll(async () => {
  temporal = new Client({
    connection: await Connection.connect({ address: config.address }),
    namespace: config.namespace,
  });
  running = await createJobWorker(config, { database, storage });
  // One worker serves the whole file (a worker runs once).
  stopped = running.worker.run();
});

afterAll(async () => {
  running.worker.shutdown();
  await stopped;
  await starter.close();
  await temporal.connection.close();
  await running.connection.close();
});

// Starts an upload; confirms it when asked.
async function uploadImage(owner: string, storeId: string, confirm: boolean): Promise<string> {
  const png = createPng(8, 8);
  const { media, form } = await requestMediaUpload(database, storage, owner, storeId, {
    fileName: 'shirt.png',
    contentType: 'image/png',
    byteSize: png.byteLength,
  });
  await uploadWithForm(form, new Uint8Array(png), 'image/png');
  if (confirm) await confirmMediaUpload(database, storage, owner, storeId, media.id);
  return media.id;
}

describe('the background worker', () => {
  it('deletes an expired upload only while it is still pending', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const tenant = { userId: owner, accountId, storeId };
    const [pending, ready] = await Promise.all([
      uploadImage(owner, storeId, false),
      uploadImage(owner, storeId, true),
    ]);
    const expire = (mediaId: string) =>
      temporal.workflow.execute('removeExpiredUpload', {
        taskQueue: config.taskQueue,
        workflowId: `test-expiry-${mediaId}`,
        args: [{ tenant, mediaId, afterMs: 50 }],
      });
    await Promise.all([expire(pending), expire(ready)]);
    expect(await storage.readObjectInfo(`stores/${storeId}/media/${pending}`)).toBeNull();
    expect(await storage.readObjectInfo(`stores/${storeId}/media/${ready}`)).not.toBeNull();
  });

  it('runs a cleanup job: deletes unused released images and records the counts', async () => {
    const { owner, storeId } = await createCatalogStore();
    const [shared, own] = await Promise.all([
      uploadImage(owner, storeId, true),
      uploadImage(owner, storeId, true),
    ]);
    const product = (title: string) =>
      createProduct(database, owner, storeId, { title, variants: [{ priceMinor: 1_000 }] });
    const [first, second] = await Promise.all([product('First'), product('Second')]);
    await setProductMedia(database, owner, storeId, first.product.id, [
      { mediaId: shared, alt: '' },
      { mediaId: own, alt: '' },
    ]);
    await setProductMedia(database, owner, storeId, second.product.id, [
      { mediaId: shared, alt: '' },
    ]);
    const { releasedMediaIds } = await deleteProducts(database, owner, storeId, [first.product.id]);
    const job = await startStoreJob(database, starter, owner, storeId, {
      kind: 'media_cleanup',
      mediaIds: releasedMediaIds,
    });
    await temporal.workflow.getHandle(job.workflowId ?? '').result();
    expect(await findBackgroundJob(database, owner, storeId, job.id)).toMatchObject({
      status: 'succeeded',
      progressDone: 2,
      progressTotal: 2,
      result: { deleted: 1, kept: 1 },
    });
    expect(await storage.readObjectInfo(`stores/${storeId}/media/${own}`)).toBeNull();
    expect(await storage.readObjectInfo(`stores/${storeId}/media/${shared}`)).not.toBeNull();
  });

  it('ends a job cancelled before the worker reached it as cancelled', async () => {
    const { owner, storeId } = await createCatalogStore();
    const job = await startStoreJob(database, starter, owner, storeId, {
      kind: 'media_cleanup',
      mediaIds: [randomUUID()],
    });
    await cancelBackgroundJob(database, starter, owner, storeId, job.id);
    await temporal.workflow
      .getHandle(job.workflowId ?? '')
      .result()
      .catch(() => null);
    expect(await findBackgroundJob(database, owner, storeId, job.id)).toMatchObject({
      status: 'cancelled',
    });
  });
});
