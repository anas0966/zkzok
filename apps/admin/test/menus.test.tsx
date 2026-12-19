// The navigation menus screen in jsdom against the fake API (docs/tasks/P3-06c-navigation-
// menus.md): the menus with their place and items, the open menu's items with what their
// links point at, building a new menu in the item dialog (a page, a checked address, one
// level of children) and saving it, and a person who can only view.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import {
  createFakeContentPage,
  fakeOnlineStore,
  resetFakeOnlineStore,
} from './fake-online-store.ts';

const MENUS = '/s/store-done/online-store/navigation';

beforeEach(() => {
  resetFakeOnlineStore();
  fakeCatalog.collections = [
    { id: 'c-new', title: 'New Arrivals', kind: 'manual', productIds: [] },
  ];
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the menus screen (96)', () => {
  it('offers the first menu when there is none', async () => {
    renderAdmin(MENUS);
    expect(await screen.findByText('No menus yet')).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Online store sections' });
    expect(within(sections).getByRole('link', { name: 'Navigation' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('shows a menu’s place, items and what its links point at', async () => {
    fakeOnlineStore.menus = [
      {
        id: 'main',
        handle: 'main',
        title: { ar: 'الرئيسية', en: 'Main menu' },
        placement: 'header',
        updatedAt: '2026-12-19T10:00:00.000Z',
        items: [
          {
            title: { ar: 'جديد', en: 'New' },
            link: { type: 'collection', id: 'c-new' },
            children: [{ title: { ar: 'قديم' }, link: { type: 'collection', id: 'c-gone' } }],
          },
        ],
        targets: [{ type: 'collection', id: 'c-new', title: 'New Arrivals' }],
      },
    ];
    renderAdmin(MENUS);
    const list = await screen.findByRole('button', { name: /Main menu/u });
    expect(list).toHaveAttribute('aria-current', 'true');
    expect(within(list).getByText(/Store header/u)).toBeInTheDocument();
    const items = screen.getByRole('list', { name: 'Items' });
    expect(within(items).getByText(matchReading('Collection · New Arrivals'))).toBeInTheDocument();
    // A link whose target is gone says so; the store drops it.
    expect(within(items).getByText(matchReading('Collection · Unavailable'))).toBeInTheDocument();
  });

  it('builds a menu with a page, an address and a child, and saves it', async () => {
    fakeOnlineStore.pages = [
      createFakeContentPage({ id: 'about', handle: 'about', title: { ar: 'من نحن' } }),
    ];
    renderAdmin(MENUS);
    const [create] = await screen.findAllByRole('button', { name: 'Create menu' });
    if (!create) throw new Error('missing Create menu');
    await userEvent.click(create);
    await userEvent.type(screen.getByLabelText('Name'), 'التذييل');
    await userEvent.click(screen.getByRole('combobox', { name: 'Shows in' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Footer column' }));

    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const first = await screen.findByRole('dialog', { name: 'Add item' });
    await userEvent.type(within(first).getByLabelText('Title'), 'من نحن');
    await userEvent.click(within(first).getByRole('combobox', { name: 'Links to' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Page' }));
    await userEvent.click(within(first).getByRole('combobox', { name: 'Page' }));
    await userEvent.click(await screen.findByRole('option', { name: 'من نحن' }));
    await userEvent.click(within(first).getByRole('button', { name: 'Done' }));

    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    const second = await screen.findByRole('dialog', { name: 'Add item' });
    await userEvent.type(within(second).getByLabelText('Title'), 'بحث');
    await userEvent.click(within(second).getByRole('combobox', { name: 'Links to' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Web address' }));
    await userEvent.type(within(second).getByLabelText('Address'), 'javascript:alert(1)');
    expect(within(second).getByRole('button', { name: 'Done' })).toBeDisabled();
    await userEvent.clear(within(second).getByLabelText('Address'));
    await userEvent.type(within(second).getByLabelText('Address'), '/search?q=linen');
    await userEvent.click(within(second).getByRole('button', { name: 'Done' }));

    const items = screen.getByRole('list', { name: 'Items' });
    expect(within(items).getByText(matchReading('Page · من نحن'))).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: matchReading('Put بحث under the item above') }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save menu' }));
    expect(await screen.findByText('Menu saved')).toBeInTheDocument();
    expect(fakeOnlineStore.menuSaves[0]).toEqual({
      title: { ar: 'التذييل' },
      placement: 'footer',
      items: [
        {
          title: { ar: 'من نحن' },
          link: { type: 'page', id: 'about' },
          children: [{ title: { ar: 'بحث' }, link: { type: 'url', url: '/search?q=linen' } }],
        },
      ],
    });
    // The saved menu stays open, in the list.
    expect(await screen.findByRole('button', { name: /التذييل/u })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('lets a person who can only view read the menus, not change them', async () => {
    fakeOnlineStore.level = 'view';
    fakeOnlineStore.menus = [
      {
        id: 'main',
        handle: 'main',
        title: { ar: 'الرئيسية' },
        placement: 'header',
        updatedAt: '2026-12-19T10:00:00.000Z',
        items: [],
        targets: [],
      },
    ];
    renderAdmin(MENUS);
    expect(
      await screen.findByText('You can view the menus. Ask the owner for access to change them.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save menu' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add item' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create menu' })).not.toBeInTheDocument();
  });
});
