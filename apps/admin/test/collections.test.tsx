// The collection screens in jsdom against the fake catalog (docs/tasks/P2-06-collections.md):
// the list with types, counts and conditions, bulk hide and delete, creating an automated
// collection with a live preview, a manual one by search, unsaved changes, and read-only.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { renderAdmin, stubApi } from './admin-harness.tsx';
import { createFakeProduct, fakeCatalog, stubUploads } from './fake-catalog.ts';

const LIST = '/s/store-done/products/collections';

// Matches a text the way it reads, ignoring the isolate marks around message arguments.
function matchReading(expected: string): (content: string) => boolean {
  return (content) => content.replace(/[⁦-⁩]/gu, '') === expected;
}

beforeEach(() => {
  fakeCatalog.level = 'edit';
  fakeCatalog.refuseSave = null;
  fakeCatalog.products = [
    createFakeProduct({ id: 'p-shirt', title: 'Linen Shirt', tags: ['linen'] }),
    createFakeProduct({ id: 'p-trousers', title: 'Linen Trousers', tags: ['Linen'] }),
    createFakeProduct({ id: 'p-cap', title: 'Wool Cap', tags: ['winter'] }),
  ];
  fakeCatalog.collections = [
    {
      id: 'c-linen',
      title: 'Linen',
      kind: 'automated',
      conditions: [{ field: 'tag', operator: 'equals', value: 'linen' }],
      productIds: [],
    },
    {
      id: 'c-picks',
      title: 'Homepage picks',
      kind: 'manual',
      productIds: ['p-cap'],
      published: false,
    },
  ];
  stubApi({ signedIn: true });
  stubUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the collections list (64)', () => {
  it('shows each collection’s type, count and conditions, and hides and deletes in bulk', async () => {
    renderAdmin(LIST);
    expect(
      await screen.findByRole('heading', { name: 'Collections', level: 1 }),
    ).toBeInTheDocument();
    const table = await screen.findByRole('region', { name: 'Collections' });
    const linen = within(table).getByRole('row', { name: /Linen/u });
    expect(within(linen).getByText('Automated')).toBeInTheDocument();
    expect(within(linen).getByText('2')).toBeInTheDocument();
    expect(
      within(linen).getByText(matchReading('Product tag is equal to “linen”')),
    ).toBeInTheDocument();
    const picks = within(table).getByRole('row', { name: /Homepage picks/u });
    expect(within(picks).getByText('Hidden')).toBeInTheDocument();
    expect(within(picks).getByText('Manual')).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Catalog sections' });
    expect(within(sections).getByRole('link', { name: 'Collections' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(sections).getByRole('link', { name: 'Products' })).not.toHaveAttribute(
      'aria-current',
    );

    await userEvent.click(
      within(linen).getByRole('checkbox', { name: matchReading('Select Linen') }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(await screen.findByText(matchReading('1 collection updated'))).toBeInTheDocument();
    expect(fakeCatalog.collections[0]?.['published']).toBe(false);

    await userEvent.click(
      within(picks).getByRole('button', { name: matchReading('Actions for Homepage picks') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this collection?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete collection' }));
    expect(await screen.findByText(matchReading('1 collection deleted'))).toBeInTheDocument();
    expect(fakeCatalog.collections.map((collection) => collection.id)).toEqual(['c-linen']);
  });

  it('invites to create the first collection, and hides editing from view-only people', async () => {
    fakeCatalog.collections = [];
    renderAdmin(LIST);
    expect(await screen.findByRole('heading', { name: 'No collections yet' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Create collection' }).length).toBeGreaterThan(0);
    cleanup();
    fakeCatalog.level = 'view';
    renderAdmin(LIST);
    await screen.findByRole('heading', { name: 'No collections yet' });
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Create collection' })).toBeNull();
    });
  });
});

describe('the collection editor (65)', () => {
  it('creates an automated collection, previewing its products while editing', async () => {
    renderAdmin(`${LIST}/new`);
    expect(await screen.findByRole('heading', { name: 'New collection' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Title'), 'Linen');
    expect(screen.getByRole('radio', { name: /Automated/u })).toBeChecked();
    expect(
      screen.getByText('Fill in the conditions to see the matching products.'),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(matchReading('Condition 1 value')), 'LINEN');
    expect(await screen.findByText('Linen Trousers')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: matchReading('Products · 2 match') }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add condition' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Required.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: matchReading('Remove condition 2') }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Collection saved')).toBeInTheDocument();
    expect(fakeCatalog.collections.at(-1)).toMatchObject({
      title: 'Linen',
      kind: 'automated',
      conditions: [{ field: 'tag', operator: 'equals', value: 'LINEN' }],
    });
  });

  it('builds a manual collection by search, reorders it, and asks before leaving unsaved', async () => {
    renderAdmin(`${LIST}/c-picks`);
    expect(await screen.findByRole('heading', { name: 'Homepage picks' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Manual/u })).toBeChecked();
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search products to add' }),
      'linen',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: matchReading('Add Linen Shirt') }),
    );
    expect(screen.getByRole('button', { name: matchReading('Add Linen Shirt') })).toBeDisabled();
    await userEvent.click(
      screen.getByRole('button', { name: matchReading('Move Linen Shirt up') }),
    );

    await userEvent.click(screen.getByRole('link', { name: 'Collections' }));
    const leave = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await userEvent.click(within(leave).getByRole('button', { name: 'Keep editing' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Collection saved')).toBeInTheDocument();
    expect(fakeCatalog.collections.find((item) => item.id === 'c-picks')?.productIds).toEqual([
      'p-shirt',
      'p-cap',
    ]);
  });

  it('opens read-only for people who may only view products', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(`${LIST}/c-linen`);
    expect(
      await screen.findByText('You can view this collection but not change it.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Add condition' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});
