// The product import screen in jsdom against the fake API (docs/tasks/P2-10-product-import.md):
// upload, mapping, review, the running job and its result; refused files; read-only access.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { matchReading, readText, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog, stubUploads } from './fake-catalog.ts';
import { FAKE_IMPORT_ID, FAKE_JOB_ID, fakeImports } from './fake-imports.ts';
import { createFakeLocation, createFakeShare, fakeInventory } from './fake-inventory.ts';

// Radix selects use pointer capture; jsdom has none.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => undefined;

const IMPORT = '/s/store-done/products/import';

beforeEach(() => {
  fakeCatalog.products = [];
  fakeCatalog.level = 'edit';
  fakeInventory.locations = [
    createFakeLocation({
      id: 'loc-amman',
      name: 'Amman Central',
      stores: [createFakeShare('store-done')],
    }),
  ];
  fakeImports.imports = [];
  fakeImports.choices = [];
  fakeImports.cancelled = [];
  fakeImports.refuseScan = null;
  fakeImports.job = {};
  fakeImports.columns = [
    { name: 'Handle', samples: ['linen-shirt'], field: 'product_key' },
    { name: 'Title', samples: ['Linen Shirt'], field: 'title' },
    { name: 'Variant Price', samples: ['49.00'], field: 'price' },
    { name: 'Notes', samples: ['internal'], field: null },
  ];
  fakeImports.preview = {
    counts: { create: 2, update: 1, skip: 1, products: 3, variants: 5, images: 2 },
    issues: [{ row: 4, code: 'missing_title', value: null, skipped: true }],
  };
  stubApi({ signedIn: true });
  stubUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// Chooses a file in the upload card.
async function chooseFile(name: string, size = 1_200): Promise<void> {
  const input = await screen.findByLabelText('Choose file', { selector: 'input' });
  const file = new File(['x'.repeat(size)], name, { type: 'text/csv' });
  await userEvent.upload(input, file, { applyAccept: false });
}

describe('product import (66)', () => {
  it('opens from the products list for people who can edit', async () => {
    renderAdmin('/s/store-done/products');
    await userEvent.click(await screen.findByRole('link', { name: 'Import' }));
    expect(await screen.findByRole('heading', { name: 'Import products', level: 1 })).toBeVisible();
    expect(screen.getByText('Upload', { selector: 'span' }).closest('li')).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  it('uploads, maps, reviews and imports a file, then shows the result', async () => {
    renderAdmin(IMPORT);
    await chooseFile('products.csv');

    // Mapping: the scan's suggestion, with the unmatched column skipped.
    const mapping = await screen.findByRole('region', { name: 'Map columns' });
    expect(within(mapping).getAllByRole('row')).toHaveLength(5);
    expect(
      screen.getByText(matchReading('3 of 4 columns matched. Check the ones marked.')),
    ).toBeVisible();
    expect(
      screen.getByText((content) => readText(content).includes('detected format: Shopify')),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('combobox', { name: matchReading('Field for Notes') }));
    await userEvent.click(await screen.findByRole('option', { name: 'Tags' }));
    expect(
      screen.getByText(matchReading('4 of 4 columns matched. Check the ones marked.')),
    ).toBeVisible();
    // A field another column took is not offered again.
    await userEvent.click(screen.getByRole('combobox', { name: matchReading('Field for Notes') }));
    expect(screen.queryByRole('option', { name: 'Title' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('switch', { name: /Import as draft/u }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue to review' }));

    // Review: what was sent, and what will happen.
    await screen.findByRole('heading', { name: 'Review & import', level: 3 });
    expect(fakeImports.choices).toEqual([
      {
        mapping: ['product_key', 'title', 'price', 'tags'],
        options: { updateExisting: true, asDraft: false, locationId: 'loc-amman' },
      },
    ]);
    expect(screen.getByText('Will create').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText(matchReading('Row 4'))).toBeVisible();
    expect(screen.getByText('Title is missing')).toBeVisible();

    // Importing: progress from the job, until it ends.
    fakeImports.job = { status: 'running', progressDone: 1, progressTotal: 3 };
    await userEvent.click(screen.getByRole('button', { name: 'Import 3 products' }));
    expect(await screen.findByText(matchReading('1 of 3 products'))).toBeVisible();
    expect(screen.getByRole('progressbar', { name: 'Import progress' })).toBeVisible();
    fakeImports.job = {
      status: 'succeeded',
      progressDone: 3,
      progressTotal: 3,
      counts: [
        { name: 'created', value: 2 },
        { name: 'updated', value: 1 },
        { name: 'failed', value: 0 },
      ],
    };
    expect(
      await screen.findByRole('heading', { name: 'Import finished' }, { timeout: 4_000 }),
    ).toBeVisible();
    expect(screen.getByText('Created').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Updated').nextElementSibling).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Download skipped rows' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Go to products' })).toHaveAttribute(
      'href',
      '/s/store-done/products',
    );
  });

  it('returns to the same step from the address, and can cancel a running import', async () => {
    fakeImports.imports = [
      {
        id: FAKE_IMPORT_ID,
        status: 'importing',
        fileName: 'products.csv',
        byteSize: 2_400_000,
        source: 'woocommerce',
        rowCount: 120,
        issueCount: 0,
        jobId: FAKE_JOB_ID,
        columns: fakeImports.columns,
        options: { updateExisting: true, asDraft: true, locationId: null },
        counts: { create: 40, update: 0, skip: 0, products: 40, variants: 120, images: 0 },
        issues: [],
      },
    ];
    fakeImports.job = { status: 'running', progressDone: 10, progressTotal: 40 };
    renderAdmin(`${IMPORT}?id=${FAKE_IMPORT_ID}`);
    expect(await screen.findByText(matchReading('10 of 40 products'))).toBeVisible();
    expect(screen.getByText((content) => readText(content).includes('2.4 MB'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel import' }));
    await waitFor(() => {
      expect(fakeImports.cancelled).toEqual([FAKE_JOB_ID]);
    });
    expect(await screen.findByRole('heading', { name: 'Import cancelled' })).toBeVisible();
  });

  it('refuses files by type and size before uploading, and names a refused file', async () => {
    renderAdmin(IMPORT);
    await chooseFile('products.pdf');
    expect(await screen.findByText('Choose a .csv or .xlsx file.')).toBeVisible();
    await chooseFile('huge.csv', 10 * 1024 * 1024 + 1);
    expect(await screen.findByText('The file is larger than 10 MB.')).toBeVisible();
    expect(fakeImports.imports).toEqual([]);
    fakeImports.refuseScan = { code: 'INVALID_FILE', field: 'too_many_rows' };
    await chooseFile('big.csv');
    expect(
      await screen.findByText('The file has more than 5,000 rows. Split it and import each part.'),
    ).toBeVisible();
  });

  it('lets people who can only view look but not import', async () => {
    fakeCatalog.level = 'view';
    renderAdmin('/s/store-done/products');
    await screen.findByRole('heading', { name: 'Products', level: 1 });
    expect(screen.queryByRole('link', { name: 'Import' })).toBeNull();
    cleanup();
    fakeImports.imports = [
      {
        id: FAKE_IMPORT_ID,
        status: 'analyzed',
        fileName: 'products.csv',
        byteSize: 1_000,
        source: 'generic',
        rowCount: 3,
        issueCount: 0,
        jobId: null,
        columns: fakeImports.columns,
        options: null,
        counts: null,
        issues: [],
      },
    ];
    renderAdmin(`${IMPORT}?id=${FAKE_IMPORT_ID}`);
    expect(await screen.findByRole('button', { name: 'Continue to review' })).toBeDisabled();
  });
});
