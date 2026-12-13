// The background worker against the real Temporal development server (docs/tasks/
// P2-09-background-jobs.md): an expired upload is deleted only while still pending, a cleanup
// job deletes released images nothing uses and records its counts, and a cancelled job ends
// cancelled. Each run uses its own task queue, so runs never take each other's work.
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client, Connection } from '@temporalio/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runInTenantContext } from '@zkzok/db';
import {
  createProduct,
  deleteProducts,
  findProduct,
  findVariantsBySku,
  listVariantSummaries,
  setProductMedia,
} from '../src/modules/catalog/index.ts';
import {
  checkProductImport,
  findProductImport,
  requestProductImportUpload,
  scanProductImport,
  startProductImport,
} from '../src/modules/imports/index.ts';
import {
  applyInventoryCount,
  createStoreLocation,
  listProductStock,
} from '../src/modules/inventory/index.ts';
import {
  cancelBackgroundJob,
  createTemporalJobStarter,
  findBackgroundJob,
  readTemporalConfig,
  startStoreJob,
  type TemporalConfig,
} from '../src/modules/jobs/index.ts';
import { listAuditEvents } from '../src/modules/audit/index.ts';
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
let images: Server;
let imageOrigin = '';

beforeAll(async () => {
  temporal = new Client({
    connection: await Connection.connect({ address: config.address }),
    namespace: config.namespace,
  });
  // A local server stands in for the internet's image hosts (P2-10).
  images = createServer((request, response) => {
    if (request.url === '/shirt.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(createPng(8, 8));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => images.listen(0, '127.0.0.1', resolve));
  imageOrigin = `http://127.0.0.1:${String((images.address() as AddressInfo).port)}`;
  running = await createJobWorker(config, {
    database,
    storage,
    imageFetch: { allowPrivateAddresses: true },
  });
  // One worker serves the whole file (a worker runs once).
  stopped = running.worker.run();
});

afterAll(async () => {
  running.worker.shutdown();
  await stopped;
  await starter.close();
  await temporal.connection.close();
  await running.connection.close();
  await new Promise((resolve) => images.close(resolve));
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

  it('imports a file: creates with images and stock, updates by SKU, and records problems', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const tenant = { userId: owner, accountId, storeId };
    const [shop] = await createStoreLocation(database, owner, storeId, {
      name: 'Shop',
      kind: 'retail',
      country: 'JO',
    });
    const locationId = shop?.location.id ?? '';
    const old = await createProduct(database, owner, storeId, {
      title: 'Old cap',
      variants: [{ sku: 'OLD-1', priceMinor: 1_000 }],
    });
    const oldVariant = old.variants[0]?.id ?? '';
    await applyInventoryCount(database, owner, storeId, {
      locationId,
      variantId: oldVariant,
      onHand: 9,
    });

    const csv = [
      'Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Compare At Price,Variant Inventory Qty,Image Src',
      `shirt,Linen Shirt,Size,M,SH-M,49,65,5,${imageOrigin}/shirt.png`,
      `shirt,,Size,L,SH-L,49,,2,${imageOrigin}/missing.png`,
      'old,Old cap,,,OLD-1,12,10,3,',
    ].join('\n');
    const bytes = new TextEncoder().encode(csv);
    const { productImport, form } = await requestProductImportUpload(
      database,
      storage,
      owner,
      storeId,
      {
        fileName: 'shopify.csv',
        byteSize: bytes.byteLength,
      },
    );
    await uploadWithForm(form, bytes, 'text/csv');
    const scanned = await scanProductImport(database, storage, owner, storeId, productImport.id);
    await checkProductImport(database, storage, owner, storeId, scanned.id, {
      mapping: scanned.mapping ?? [],
      options: { updateExisting: true, asDraft: false, locationId },
    });
    const started = await startProductImport(database, starter, owner, storeId, scanned.id);
    const job = await findBackgroundJob(database, owner, storeId, started.jobId ?? '');
    await temporal.workflow.getHandle(job.workflowId ?? '').result();

    expect(await findBackgroundJob(database, owner, storeId, job.id)).toMatchObject({
      status: 'succeeded',
      progressDone: 2,
      progressTotal: 2,
      result: { created: 1, updated: 1, failed: 0 },
    });
    const finished = await findProductImport(database, owner, storeId, scanned.id);
    expect(finished.status).toBe('finished');
    // The worker records the ending as "System", tagged with the store (P2-11).
    const { events } = await listAuditEvents(database, owner, accountId, {
      visibleStoreIds: null,
      limit: 10,
    });
    expect(events.map((event) => [event.action, event.actorType, event.storeIds])).toEqual([
      ['product.importFinished', 'system', [storeId]],
    ]);
    expect(events[0]?.details).toMatchObject({ status: 'succeeded', created: 1, updated: 1 });
    expect(finished.issues).toEqual([
      { row: 3, code: 'image_failed', value: `${imageOrigin}/missing.png`, skipped: false },
    ]);

    const ids = await runInTenantContext(database, tenant, (tx) => findVariantsBySku(tx, ['SH-M']));
    const [summary] = await runInTenantContext(database, tenant, (tx) =>
      listVariantSummaries(tx, [ids.get('SH-M') ?? '']),
    );
    // The test store's currency is JOD (three decimals).
    const shirt = await findProduct(database, owner, storeId, summary?.productId ?? '');
    expect(shirt.product).toMatchObject({ title: 'Linen Shirt', status: 'active' });
    expect(shirt.media).toHaveLength(1);
    expect(shirt.variants.map((v) => [v.sku, v.priceMinor, v.compareAtPriceMinor])).toEqual([
      ['SH-M', 49_000, 65_000],
      ['SH-L', 49_000, null],
    ]);
    const [shirtStock, oldStock] = await listProductStock(database, owner, storeId, [
      shirt.product.id,
      old.product.id,
    ]);
    expect(shirtStock?.available).toBe(7);
    // The existing cap: new price (its compare-at price is not above it, so dropped) and the
    // counted stock (9 → 3).
    const updated = await findProduct(database, owner, storeId, old.product.id);
    expect(updated.variants[0]).toMatchObject({ priceMinor: 12_000, compareAtPriceMinor: null });
    expect(oldStock?.available).toBe(3);
  });
});
