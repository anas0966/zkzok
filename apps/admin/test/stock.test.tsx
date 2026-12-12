// A store's stock in jsdom against the fake API (docs/tasks/P2-08-inventory-screen.md): the
// inventory screen's cards, filters, adjustments and history; the products list's stock
// column; the editor's alert levels and stock per location; and screen 11's low stock and
// stock by SKU.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { DONE_STORE, matchReading, readText, renderAdmin, stubApi } from './admin-harness.tsx';
import { createFakeProduct, fakeCatalog } from './fake-catalog.ts';
import { createFakeLocation, createFakeShare, fakeInventory } from './fake-inventory.ts';

// Radix selects use pointer capture; jsdom has none.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => undefined;

// A screen 16 row of the fake API.
function createFakeRow(
  sku: string,
  optionValues: string[],
  available: number,
  status: string,
): Record<string, unknown> {
  return {
    locationId: 'loc-amman',
    onHand: available,
    reserved: 0,
    incoming: sku.endsWith('-S') ? 6 : 0,
    available,
    status,
    variant: {
      id: `variant-${sku}`,
      productId: 'product-shirt',
      productTitle: 'Linen Shirt',
      optionValues,
      sku,
      lowStockThreshold: 5,
    },
  };
}

const SECOND_STORE = { ...DONE_STORE, id: 'store-two', name: 'Kids Corner', subdomain: 'kids' };

beforeEach(() => {
  fakeCatalog.level = 'edit';
  fakeCatalog.canExport = false;
  fakeCatalog.products = [];
  fakeInventory.adjustments = [];
  fakeInventory.productStock = [];
  fakeInventory.locationStock = {};
  fakeInventory.movements = [
    {
      id: 'move-1',
      delta: -2,
      onHandAfter: 3,
      reason: 'damaged',
      note: 'Torn seam',
      occurredAt: '2026-12-10T09:30:00.000Z',
      variant: { productTitle: 'Linen Shirt', optionValues: ['White', 'M'], sku: 'LS-M' },
    },
  ];
  fakeInventory.locations = [
    createFakeLocation({
      id: 'loc-amman',
      name: 'Amman Central',
      stores: [
        createFakeShare('store-done', { onHand: 11_240, skuCount: 3 }),
        createFakeShare('store-two', { onHand: 120, skuCount: 1 }),
      ],
    }),
    createFakeLocation({
      id: 'loc-abdoun',
      name: 'Abdoun Store',
      kind: 'retail',
      shared: false,
      stores: [createFakeShare('store-done', { priority: 2, onHand: 1_140 })],
    }),
  ];
  fakeInventory.levels = [
    createFakeRow('LS-S', ['White', 'S'], 20, 'in'),
    createFakeRow('LS-M', ['White', 'M'], 3, 'low'),
    createFakeRow('LS-L', ['White', 'L'], 0, 'out'),
  ];
  stubApi({ signedIn: true, stores: [{ ...DONE_STORE }, { ...SECOND_STORE }] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the inventory screen (16)', () => {
  it('shows the store’s locations and the chosen one’s rows, filtered', async () => {
    renderAdmin('/s/store-done/inventory');
    const cards = await screen.findByRole('list', { name: 'Locations' });
    const amman = within(cards).getByRole('button', { name: /^Amman Central/u });
    expect(amman).toHaveAttribute('aria-pressed', 'true');
    expect(readText(amman)).toContain('11,240 units · shared with 1 store');
    expect(readText(within(cards).getByRole('button', { name: /^Abdoun Store/u }))).toContain(
      'Own',
    );

    const table = await screen.findByRole('region', { name: 'Inventory' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(readText(within(table).getByRole('row', { name: /LS-S/u }))).toContain('6');
    expect(readText(within(table).getByRole('row', { name: /LS-M/u }))).toContain('Low stock');

    await userEvent.click(screen.getByRole('button', { name: 'Low stock only' }));
    await waitFor(() => {
      expect(
        within(screen.getByRole('region', { name: 'Inventory' })).getAllByRole('row'),
      ).toHaveLength(3);
    });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search SKU or product…' }), 'ls-l');
    await waitFor(() => {
      expect(
        within(screen.getByRole('region', { name: 'Inventory' })).getAllByRole('row'),
      ).toHaveLength(2);
    });
  });

  it('exports every row matching the filters, for roles with the export right', async () => {
    renderAdmin('/s/store-done/inventory');
    await screen.findByRole('region', { name: 'Inventory' });
    expect(screen.queryByRole('button', { name: 'Export' })).toBeNull();
    cleanup();
    fakeCatalog.canExport = true;
    const files: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => {
          files.push(blob);
          return 'blob:stock';
        },
        revokeObjectURL: () => undefined,
      }),
    );
    renderAdmin('/s/store-done/inventory');
    await userEvent.click(await screen.findByRole('button', { name: 'Export' }));
    await waitFor(() => {
      expect(files).toHaveLength(1);
    });
    const csv = (await files[0]?.text()) ?? '';
    expect(csv).toContain('"Product · variant","SKU","On hand"');
    expect(csv).toContain('"Linen Shirt · White / M","LS-M","3","0","0","3","Low stock"');
    expect(csv.trim().split('\r\n')).toHaveLength(1 + 3);
  });

  it('adjusts a quantity by difference with a reason, and shows the history', async () => {
    renderAdmin('/s/store-done/inventory');
    await userEvent.click(
      await screen.findByRole('button', {
        name: /Adjust available of\W+Linen Shirt · White \/ M/u,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByRole('textbox', { name: 'New available' });
    await userEvent.type(field, '1');
    expect(within(dialog).getByText('-2')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Reason' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Damaged' }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Note (optional)' }), 'Torn');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(fakeInventory.adjustments).toEqual([
        {
          locationId: 'loc-amman',
          variantId: 'variant-LS-M',
          delta: -2,
          reason: 'damaged',
          note: 'Torn',
        },
      ]);
    });

    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    const history = await screen.findByRole('dialog');
    expect(await within(history).findByText('Torn seam')).toBeInTheDocument();
    expect(within(history).getByText('Damaged')).toBeInTheDocument();
  });

  it('refuses an unchanged quantity, and shows quantities read-only for view access', async () => {
    renderAdmin('/s/store-done/inventory');
    await userEvent.click(
      await screen.findByRole('button', {
        name: /Adjust available of\W+Linen Shirt · White \/ S/u,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'New available' }), '20');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('The quantity is the same.')).toBeInTheDocument();
    expect(fakeInventory.adjustments).toEqual([]);
    cleanup();

    fakeCatalog.level = 'view';
    renderAdmin('/s/store-done/inventory');
    const table = await screen.findByRole('region', { name: 'Inventory' });
    expect(within(table).queryByRole('button')).toBeNull();
  });
});

describe('stock in the products screens (15, 18)', () => {
  it('shows each product’s stock in the list', async () => {
    fakeCatalog.products = [
      createFakeProduct({ id: 'product-shirt', title: 'Linen Shirt' }),
      createFakeProduct({ id: 'product-jacket', title: 'Denim Jacket' }),
      createFakeProduct({ id: 'product-card', title: 'Gift Card' }),
    ];
    fakeInventory.productStock = [
      {
        productId: 'product-shirt',
        tracked: true,
        available: 412,
        locationCount: 3,
        status: 'in',
        variants: [],
      },
      {
        productId: 'product-jacket',
        tracked: true,
        available: 3,
        locationCount: 1,
        status: 'low',
        variants: [],
      },
      {
        productId: 'product-card',
        tracked: false,
        available: 0,
        locationCount: 0,
        status: 'untracked',
        variants: [],
      },
    ];
    renderAdmin('/s/store-done/products');
    const table = await screen.findByRole('region', { name: 'Products' });
    await waitFor(() => {
      expect(readText(within(table).getByRole('row', { name: /Linen Shirt/u }))).toContain(
        '412 in stock · 3 locations',
      );
    });
    expect(readText(within(table).getByRole('row', { name: /Denim Jacket/u }))).toContain(
      '3 in stock · low',
    );
    expect(readText(within(table).getByRole('row', { name: /Gift Card/u }))).toContain(
      'Not tracked',
    );
  });

  it('shows each variant’s alert level and stock per location in the editor', async () => {
    const variant = (id: string, size: string, lowStockThreshold: number) => ({
      ...createFakeProduct({ title: 'x' }).variants[0],
      id,
      optionValues: [size],
      sku: `LS-${size}`,
      lowStockThreshold,
    });
    fakeCatalog.products = [
      createFakeProduct({
        id: 'product-shirt',
        title: 'Linen Shirt',
        options: [{ id: 'size', name: 'Size', values: ['M', 'L'] }],
        variants: [variant('v-m', 'M', 5), variant('v-l', 'L', 2)],
      }),
    ];
    fakeInventory.productStock = [
      {
        productId: 'product-shirt',
        tracked: true,
        available: 33,
        locationCount: 2,
        status: 'in',
        variants: [
          {
            variantId: 'v-m',
            status: 'in',
            available: 33,
            levels: [
              { locationId: 'loc-amman', available: 30 },
              { locationId: 'loc-abdoun', available: 3 },
            ],
          },
          { variantId: 'v-l', status: 'out', available: 0, levels: [] },
        ],
      },
    ];
    renderAdmin('/s/store-done/products/product-shirt');
    const table = await screen.findByRole('region', { name: 'Variants' });
    expect(await within(table).findByRole('columnheader', { name: 'Amman Central' })).toBeVisible();
    const medium = within(table).getByRole('row', { name: /^M/u });
    expect(within(medium).getByRole('textbox', { name: /Low stock alert of\W+M/u })).toHaveValue(
      '5',
    );
    expect(readText(medium)).toContain('30');
    expect(within(table).getByRole('textbox', { name: /Low stock alert of\W+L/u })).toHaveValue(
      '2',
    );
  });
});

describe('a warehouse’s low stock and stock by SKU (11)', () => {
  it('counts low SKUs per store and lists each SKU’s quantity per store', async () => {
    fakeInventory.locationStock = {
      'loc-amman': {
        stores: [
          { storeId: 'store-done', lowStockCount: 3 },
          { storeId: 'store-two', lowStockCount: 0 },
        ],
        skus: [
          {
            sku: 'LS-M',
            productTitle: 'Linen Shirt',
            optionValues: ['White', 'M'],
            stores: [
              { storeId: 'store-done', onHand: 3, available: 3, status: 'low' },
              { storeId: 'store-two', onHand: 40, available: 40, status: 'in' },
            ],
          },
        ],
      },
    };
    renderAdmin('/warehouses');
    const stock = await screen.findByRole('region', {
      name: matchReading('Stock by store · Amman Central'),
    });
    await waitFor(() => {
      expect(readText(within(stock).getByRole('row', { name: /Odeh Home/u }))).toContain('3 SKUs');
    });
    expect(readText(within(stock).getByRole('row', { name: /Kids Corner/u }))).toContain('None');

    await userEvent.click(screen.getByRole('button', { name: 'By SKU' }));
    const row = within(
      screen.getByRole('region', { name: matchReading('Stock by store · Amman Central') }),
    ).getByRole('row', { name: /LS-M/u });
    expect(readText(row)).toContain('LS-MLinen Shirt · White / M340');
  });
});
