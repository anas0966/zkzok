// The content pages screens in jsdom against the fake API (docs/tasks/P3-06b-content-pages.md):
// the list (94) with visibility, bulk hide and delete; the editor with texts per language, the
// store's title required, a taken address, previewing, and a person who can only view.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import {
  createFakeContentPage,
  fakeOnlineStore,
  resetFakeOnlineStore,
} from './fake-online-store.ts';

const LIST = '/s/store-done/online-store/pages';

beforeEach(() => {
  resetFakeOnlineStore();
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the pages list (94)', () => {
  it('offers the first page when there is none', async () => {
    renderAdmin(LIST);
    expect(await screen.findByText('No pages yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Add page' })[0]).toHaveAttribute(
      'href',
      '/s/store-done/online-store/pages/new',
    );
    const sections = screen.getByRole('navigation', { name: 'Online store sections' });
    expect(within(sections).getByRole('link', { name: 'Pages' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(sections).getByRole('link', { name: 'Themes' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  it('shows each page’s address and visibility, and hides and deletes in bulk', async () => {
    fakeOnlineStore.pages = [
      createFakeContentPage({
        id: 'about',
        handle: 'about',
        title: { ar: 'من نحن', en: 'About us' },
      }),
      createFakeContentPage({
        id: 'ramadan',
        handle: 'ramadan',
        title: { ar: 'دليل هدايا رمضان' },
        published: false,
        visible: false,
      }),
      createFakeContentPage({
        id: 'eid',
        handle: 'eid',
        title: { ar: 'العيد' },
        publishAt: '2030-01-01T00:00:00.000Z',
        visible: false,
      }),
    ];
    renderAdmin(LIST);
    const table = await screen.findByRole('region', { name: 'Pages' });
    // The admin's language (English) where the page has it, the store's (Arabic) otherwise.
    const about = within(table).getByRole('row', { name: /About us/u });
    expect(within(about).getByText(matchReading('/pages/about'))).toBeInTheDocument();
    expect(within(about).getByText('Visible')).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /رمضان/u })).getByText('Hidden'),
    ).toBeInTheDocument();
    expect(
      within(within(table).getByRole('row', { name: /العيد/u })).getByText('Scheduled'),
    ).toBeInTheDocument();

    await userEvent.click(
      within(about).getByRole('checkbox', { name: matchReading('Select About us') }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(await screen.findByText('1 page updated')).toBeInTheDocument();
    expect(fakeOnlineStore.pages[0]?.['published']).toBe(false);

    await userEvent.click(within(table).getByRole('checkbox', { name: 'Select all pages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Delete 3 pages' }));
    expect(await screen.findByText('3 pages deleted')).toBeInTheDocument();
    expect(fakeOnlineStore.pages).toEqual([]);
  });
});

describe('the page editor', () => {
  it('saves a new page with texts per language and opens it', async () => {
    renderAdmin(`${LIST}/new`);
    expect(await screen.findByRole('heading', { name: 'New page', level: 1 })).toBeInTheDocument();
    // Without the store's own title, nothing is sent.
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText(matchReading('Add a title in Arabic, the store’s language.')),
    ).toBeInTheDocument();
    expect(fakeOnlineStore.pageSaves).toHaveLength(0);

    await userEvent.type(screen.getByLabelText('Title'), 'من نحن');
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Editing language' })).getByRole('radio', {
        name: 'English',
      }),
    );
    expect(screen.getByLabelText('Title')).toHaveValue('');
    await userEvent.type(screen.getByLabelText('Title'), 'About us');
    await userEvent.type(screen.getByLabelText('Page title'), 'About Odeh Home');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Page saved')).toBeInTheDocument();
    expect(fakeOnlineStore.pageSaves[0]).toEqual({
      title: { ar: 'من نحن', en: 'About us' },
      bodyHtml: {},
      seoTitle: { en: 'About Odeh Home' },
      seoDescription: {},
      published: true,
      publishAt: null,
    });
    // The saved page opens at its own address.
    expect(await screen.findByRole('heading', { name: 'About us', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Visible')).toBeInTheDocument();
  });

  it('shows a taken address on its field, and previews the page in the store', async () => {
    fakeOnlineStore.pages = [
      createFakeContentPage({
        id: 'ramadan',
        handle: 'ramadan',
        title: { ar: 'دليل هدايا رمضان' },
        published: false,
        visible: false,
      }),
    ];
    const opened = vi.fn();
    vi.stubGlobal('open', opened);
    renderAdmin(`${LIST}/ramadan`);
    expect(
      await screen.findByRole('heading', { name: 'دليل هدايا رمضان', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    await waitFor(() => {
      expect(opened).toHaveBeenCalledWith(
        'https://odeh-home.zkzok.test/pages/ramadan?preview_theme=v1.store.1.sig',
        '_blank',
        'noopener',
      );
    });

    const handle = screen.getByLabelText('URL handle');
    await userEvent.clear(handle);
    await userEvent.type(handle, 'taken');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Check the highlighted fields and try again.'),
    ).toBeInTheDocument();
    expect(handle).toHaveAttribute('aria-invalid', 'true');
  });

  it('lets a person who can only view read the page, not change it', async () => {
    fakeOnlineStore.level = 'view';
    fakeOnlineStore.pages = [
      createFakeContentPage({ id: 'about', handle: 'about', title: { ar: 'من نحن' } }),
    ];
    renderAdmin(`${LIST}/about`);
    expect(
      await screen.findByText('You can view this page. Ask the owner for access to change it.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    cleanup();
    renderAdmin(LIST);
    expect(await screen.findByRole('region', { name: 'Pages' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add page' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Select all pages' })).not.toBeInTheDocument();
  });
});
