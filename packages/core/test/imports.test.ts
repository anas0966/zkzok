// The import services (docs/tasks/P2-10-product-import.md): a signed upload of a CSV file,
// scanning it into columns and a suggested mapping, checking a mapping against the store's
// SKUs and locations (nothing created), starting the import as a job, and who may do it.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createProduct } from '../src/modules/catalog/index.ts';
import {
  ImportError,
  checkProductImport,
  findProductImport,
  requestProductImportUpload,
  scanProductImport,
  startProductImport,
} from '../src/modules/imports/index.ts';
import { createStoreLocation } from '../src/modules/inventory/index.ts';
import { fakeJobs } from './jobs-harness.ts';
import { storage, uploadWithForm } from './media-harness.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

// The error a call throws.
async function catchImportError(work: Promise<unknown>): Promise<ImportError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ImportError) return error;
    throw error;
  }
  throw new Error('expected an ImportError');
}

const CSV = [
  'Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Inventory Qty',
  'shirt,Linen Shirt,Size,M,SH-M,49,5',
  'shirt,,Size,L,SH-L,49,2',
  'cap,Cap,,,CAP-1,15,1',
  'bad,Bad,,,BAD-1,free,1',
].join('\n');

// Uploads a CSV file to a new import and scans it.
async function uploadCsv(owner: string, storeId: string, text = CSV) {
  const bytes = new TextEncoder().encode(text);
  const { productImport, form } = await requestProductImportUpload(
    client,
    storage,
    owner,
    storeId,
    {
      fileName: 'export.csv',
      byteSize: bytes.byteLength,
    },
  );
  const sent = await uploadWithForm(form, bytes, 'text/csv');
  expect(sent.ok).toBe(true);
  return scanProductImport(client, storage, owner, storeId, productImport.id);
}

describe('product imports', () => {
  it('scans a file, checks a mapping against the store, and starts the import', async () => {
    const { owner, storeId } = await createCatalogStore();
    // The cap is already in the store.
    await createProduct(client, owner, storeId, {
      title: 'Old cap',
      variants: [{ sku: 'CAP-1', priceMinor: 900 }],
    });
    const [location] = await createStoreLocation(client, owner, storeId, {
      name: 'Shop',
      kind: 'retail',
      country: 'JO',
    });
    const scanned = await uploadCsv(owner, storeId);
    expect(scanned).toMatchObject({
      status: 'analyzed',
      source: 'shopify',
      rowCount: 4,
      fileType: 'csv',
    });
    expect(scanned.columns?.[1]).toEqual({ name: 'Title', samples: ['Linen Shirt', 'Cap', 'Bad'] });
    expect(scanned.mapping).toEqual([
      'product_key',
      'title',
      'option1_name',
      'option1_value',
      'sku',
      'price',
      'quantity',
    ]);

    const options = {
      updateExisting: false,
      asDraft: true,
      locationId: location?.location.id ?? null,
    };
    const skipped = await checkProductImport(client, storage, owner, storeId, scanned.id, {
      mapping: scanned.mapping ?? [],
      options,
    });
    expect(skipped.counts).toEqual({
      create: 1,
      update: 0,
      skip: 2,
      products: 1,
      variants: 2,
      images: 0,
    });
    expect(skipped.issues.map((issue) => [issue.row, issue.code])).toEqual([
      [4, 'sku_exists'],
      [5, 'invalid_price'],
    ]);

    const updating = await checkProductImport(client, storage, owner, storeId, scanned.id, {
      mapping: scanned.mapping ?? [],
      options: { ...options, updateExisting: true },
    });
    expect(updating.counts).toMatchObject({
      create: 1,
      update: 1,
      skip: 1,
      products: 2,
      variants: 3,
    });

    const started = await startProductImport(client, fakeJobs, owner, storeId, scanned.id);
    expect(started.status).toBe('importing');
    expect(fakeJobs.started.at(-1)).toMatchObject({
      workflow: 'runProductImport',
      input: { importId: scanned.id, jobId: started.jobId },
    });
    expect(await findProductImport(client, owner, storeId, scanned.id)).toMatchObject({
      status: 'importing',
      jobId: started.jobId,
    });
    // A running import cannot be checked or started again.
    expect(
      (await catchImportError(startProductImport(client, fakeJobs, owner, storeId, scanned.id)))
        .code,
    ).toBe('INVALID_STATE');
  });

  it('keeps a signed upload form to its own key and declared size (P2-12)', async () => {
    const { owner, storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    const bytes = new TextEncoder().encode(CSV);
    const { form } = await requestProductImportUpload(client, storage, owner, storeId, {
      fileName: 'export.csv',
      byteSize: bytes.byteLength,
    });
    // Another store's path, with this store's signature.
    const elsewhere = {
      ...form,
      fields: { ...form.fields, key: `stores/${other.storeId}/imports/${randomUUID()}.csv` },
    };
    expect((await uploadWithForm(elsewhere, bytes, 'text/csv')).ok).toBe(false);
    // More bytes than declared.
    const larger = new TextEncoder().encode(`${CSV}\n${'x'.repeat(64)}`);
    expect((await uploadWithForm(form, larger, 'text/csv')).ok).toBe(false);
    // Another type than signed (the form's field, which the stored object takes).
    const html = { ...form, fields: { ...form.fields, 'Content-Type': 'text/html' } };
    expect((await uploadWithForm(html, bytes, 'text/html')).ok).toBe(false);
    expect((await uploadWithForm(form, bytes, 'text/csv')).ok).toBe(true);
  });

  it('refuses wrong files, mappings and locations, and keeps imports to the store', async () => {
    const { owner, accountId, storeId } = await createCatalogStore();
    const refusedType = await catchImportError(
      requestProductImportUpload(client, storage, owner, storeId, {
        fileName: 'export.xls',
        byteSize: 10,
      }),
    );
    expect([refusedType.code, refusedType.field]).toEqual(['VALIDATION', 'fileName']);
    const tooLarge = await catchImportError(
      requestProductImportUpload(client, storage, owner, storeId, {
        fileName: 'export.csv',
        byteSize: 11 * 1024 * 1024,
      }),
    );
    expect(tooLarge.field).toBe('byteSize');

    // Not uploaded yet.
    const { productImport } = await requestProductImportUpload(client, storage, owner, storeId, {
      fileName: 'export.csv',
      byteSize: 10,
    });
    const missing = await catchImportError(
      scanProductImport(client, storage, owner, storeId, productImport.id),
    );
    expect([missing.code, missing.field]).toEqual(['INVALID_FILE', 'not_uploaded']);
    expect(
      (
        await catchImportError(
          startProductImport(client, fakeJobs, owner, storeId, productImport.id),
        )
      ).code,
    ).toBe('INVALID_STATE');

    const scanned = await uploadCsv(owner, storeId);
    const options = { updateExisting: false, asDraft: true, locationId: null };
    const short = await catchImportError(
      checkProductImport(client, storage, owner, storeId, scanned.id, {
        mapping: ['title'],
        options,
      }),
    );
    expect(short.field).toBe('mapping');
    const twice = await catchImportError(
      checkProductImport(client, storage, owner, storeId, scanned.id, {
        mapping: ['title', 'title', null, null, null, 'price', null],
        options,
      }),
    );
    expect(twice.field).toBe('mapping');
    const other = await createCatalogStore(owner, accountId);
    const [theirs] = await createStoreLocation(client, owner, other.storeId, {
      name: 'Theirs',
      kind: 'retail',
      country: 'JO',
    });
    const wrongPlace = await catchImportError(
      checkProductImport(client, storage, owner, storeId, scanned.id, {
        mapping: scanned.mapping ?? [],
        options: { ...options, locationId: theirs?.location.id ?? null },
      }),
    );
    expect(wrongPlace.field).toBe('options.locationId');

    // Another store does not see it; products: view reads but cannot change it.
    expect(
      (await catchImportError(findProductImport(client, owner, other.storeId, scanned.id))).code,
    ).toBe('NOT_FOUND');
    const support = await addMemberWithRole(owner, accountId, storeId, 'support');
    expect((await findProductImport(client, support, storeId, scanned.id)).id).toBe(scanned.id);
    expect(
      (await catchImportError(scanProductImport(client, storage, support, storeId, scanned.id)))
        .code,
    ).toBe('FORBIDDEN');
  });
});
