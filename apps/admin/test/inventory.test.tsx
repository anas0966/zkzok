// The inventory screens in jsdom against the fake stock (docs/tasks/P2-07-inventory.md): the
// shared warehouses with their cards and stock by store, adding a warehouse, its details and
// linked stores, the store's locations with priority, pickup and settings, and transfers.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DONE_STORE, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { createFakeLocation, createFakeShare, fakeInventory } from './fake-inventory.ts';

vi.setConfig({ testTimeout: 30_000 });

// Radix selects use pointer capture and scroll the chosen option into view; jsdom has neither.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => undefined;
Element.prototype.scrollIntoView = () => undefined;

// Matches a text the way it reads, ignoring the isolate marks around message arguments.
function matchReading(expected: string): (content: string) => boolean {
  return (content) => content.replace(/[⁦-⁩]/gu, '') === expected;
}

const SECOND_STORE = { ...DONE_STORE, id: 'store-two', name: 'Kids Corner', subdomain: 'kids' };

beforeEach(() => {
  fakeCatalog.level = 'edit';
  fakeInventory.settings = { fulfilmentRule: 'priority', protectOtherStores: true };
  fakeInventory.transfers = [];
  fakeInventory.stock = [];
  fakeInventory.locations = [
    createFakeLocation({
      id: 'loc-amman',
      name: 'Amman Central',
      capacityUnits: 1000,
      capacityPercent: 42,
      skuCount: 3,
      onHand: 420,
      stores: [
        createFakeShare('store-done', { priority: 1, skuCount: 2, onHand: 300, available: 300 }),
        createFakeShare('store-two', { priority: 1, skuCount: 1, onHand: 120, available: 120 }),
      ],
    }),
    createFakeLocation({
      id: 'loc-dubai',
      name: 'Dubai 3PL',
      kind: 'third_party',
      operatorName: 'ShipHub',
      country: 'AE',
      city: null,
      stores: [createFakeShare('store-done', { priority: 2 })],
    }),
  ];
  stubApi({ signedIn: true, stores: [{ ...DONE_STORE }, { ...SECOND_STORE }] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('shared warehouses (11, 87)', () => {
  it('shows each warehouse’s figures and the chosen one’s stock by store', async () => {
    renderAdmin('/warehouses');
    const cards = await screen.findByRole('list', { name: 'Warehouses' });
    expect(
      within(cards).getByRole('button', { name: matchReading('Show stock of Amman Central') }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(within(cards).getByText('420')).toBeInTheDocument();
    expect(within(cards).getByText('42%')).toBeInTheDocument();
    expect(
      within(cards).getByText(matchReading('Run by ShipHub · United Arab Emirates')),
    ).toBeInTheDocument();
    const stock = screen.getByRole('region', {
      name: matchReading('Stock by store · Amman Central'),
    });
    expect(within(stock).getByRole('row', { name: /Odeh Home/u })).toHaveTextContent('300');
    expect(within(stock).getByRole('row', { name: /Kids Corner/u })).toHaveTextContent('120');

    await userEvent.click(
      within(cards).getByRole('button', { name: matchReading('Show stock of Dubai 3PL') }),
    );
    expect(
      await screen.findByRole('heading', { name: matchReading('Stock by store · Dubai 3PL') }),
    ).toBeInTheDocument();
  });

  it('adds a warehouse, then edits it and links a store from its page', async () => {
    renderAdmin('/warehouses');
    await userEvent.click(await screen.findByRole('button', { name: 'Add warehouse' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add warehouse' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Required.')).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Zarqa Depot');
    await userEvent.type(within(dialog).getByLabelText('Capacity (units)'), '500');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('heading', { name: 'Zarqa Depot', level: 1 }),
    ).toBeInTheDocument();
    expect(fakeInventory.locations.at(-1)).toMatchObject({
      name: 'Zarqa Depot',
      capacityUnits: 500,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Link store' }));
    const link = await screen.findByRole('dialog', { name: 'Link a store' });
    await userEvent.click(within(link).getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Store linked')).toBeInTheDocument();
    expect(fakeInventory.locations.at(-1)?.stores.map((store) => store.storeId)).toEqual([
      'store-done',
    ]);
  });

  it('turns a store’s selling from a warehouse off on its page', async () => {
    renderAdmin('/warehouses/loc-amman');
    const linked = await screen.findByRole('region', { name: 'Linked stores' });
    expect(within(linked).getByRole('row', { name: /Kids Corner/u })).toHaveTextContent('120');
    await userEvent.click(
      within(linked).getByRole('switch', { name: matchReading('Sell from here: Kids Corner') }),
    );
    await waitFor(() => {
      expect(fakeInventory.locations[0]?.stores[1]?.enabled).toBe(false);
    });
  });
});

describe('store settings · locations (44)', () => {
  const PAGE = '/s/store-done/settings/locations';

  it('orders locations, sets pickup and the store’s settings, and links a shared warehouse', async () => {
    fakeInventory.locations.push(createFakeLocation({ id: 'loc-irbid', name: 'Irbid Hub' }));
    renderAdmin('/s/store-done/settings');
    const list = await screen.findByRole('list', { name: 'Locations' });
    const names = () =>
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    expect(names()[0]).toContain('Amman Central');
    expect(names()[0]).toContain('Shared with 1 other store');
    await userEvent.click(
      within(list).getByRole('button', { name: matchReading('Move Dubai 3PL up') }),
    );
    await waitFor(() => {
      expect(names()[0]).toContain('Dubai 3PL');
    });
    await userEvent.click(
      within(list).getByRole('switch', { name: matchReading('Pickup at Amman Central') }),
    );
    await waitFor(() => {
      expect(fakeInventory.locations[0]?.stores[0]?.pickup).toBe(true);
    });
    await userEvent.click(screen.getByRole('radio', { name: /Closest location/u }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Protect other stores’ stock' }));
    await waitFor(() => {
      expect(fakeInventory.settings).toEqual({
        fulfilmentRule: 'closest',
        protectOtherStores: false,
      });
    });

    await userEvent.click(screen.getByRole('button', { name: 'Link shared warehouse' }));
    const dialog = await screen.findByRole('dialog', { name: 'Link a shared warehouse' });
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Link' })).toBeEnabled();
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Link' }));
    await waitFor(() => {
      expect(names().some((name) => name.includes('Irbid Hub'))).toBe(true);
    });
    expect(screen.getByRole('link', { name: 'Locations' })).toHaveAttribute('href', PAGE);
  });

  it('adds a location of the store’s own, and opens read-only for view access', async () => {
    renderAdmin(PAGE);
    await userEvent.click(await screen.findByRole('button', { name: 'Add location' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add location' });
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Abdoun Store');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    const list = await screen.findByRole('list', { name: 'Locations' });
    expect(await within(list).findByText('Abdoun Store')).toBeInTheDocument();
    expect(within(list).getAllByText('Own location').length).toBeGreaterThan(0);
    cleanup();
    fakeCatalog.level = 'view';
    renderAdmin(PAGE);
    await screen.findByRole('list', { name: 'Locations' });
    expect(screen.queryByRole('button', { name: 'Add location' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Protect other stores’ stock' })).toBeDisabled();
  });
});

describe('transfers (88)', () => {
  it('creates a transfer from the source’s stock, then receives it from the list', async () => {
    fakeInventory.stock = [
      {
        variant: { id: 'v-shirt', productTitle: 'Linen Shirt', optionValues: ['L'], sku: 'LS-L' },
        toVariantId: 'v-shirt',
        atSource: 40,
        atDestination: 3,
      },
      {
        variant: { id: 'v-cap', productTitle: 'Wool Cap', optionValues: [], sku: null },
        toVariantId: null,
        atSource: 5,
        atDestination: 0,
      },
    ];
    renderAdmin('/warehouses/transfers/new');
    expect(
      await screen.findByText('Choose where the stock comes from and where it goes.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('combobox', { name: 'From' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Dubai 3PL' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'To' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Amman Central' }));
    const items = await screen.findByRole('region', { name: 'Items' });
    expect(
      within(items).getByText('No product with this SKU in the destination store'),
    ).toBeInTheDocument();
    const shirt = within(items).getByLabelText(matchReading('Quantity of Linen Shirt / L'));
    await userEvent.click(
      within(items).getByRole('button', { name: matchReading('More Linen Shirt / L') }),
    );
    await userEvent.clear(shirt);
    await userEvent.type(shirt, '99');
    expect(shirt).toHaveValue('40');
    expect(screen.getByText(matchReading('1 SKU · 40 units'))).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Carrier'), 'Aramex');
    await userEvent.click(screen.getByRole('button', { name: 'Create transfer' }));
    expect(await screen.findByText('Transfer created')).toBeInTheDocument();
    expect(fakeInventory.transfers[0]).toMatchObject({
      fromLocationId: 'loc-dubai',
      toLocationId: 'loc-amman',
      fromStoreId: 'store-done',
      toStoreId: 'store-done',
      carrier: 'Aramex',
      lines: [{ fromVariantId: 'v-shirt', quantity: 40 }],
    });

    const list = await screen.findByRole('region', { name: 'Transfers' });
    const row = within(list).getByRole('row', { name: /T-1001/u });
    expect(within(row).getByText('In transit')).toBeInTheDocument();
    await userEvent.click(
      within(row).getByRole('button', { name: matchReading('Actions for T-1001') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Receive' }));
    expect(await screen.findByText('Transfer received')).toBeInTheDocument();
    expect(fakeInventory.transfers[0]?.['status']).toBe('received');
  });
});
