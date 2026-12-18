// The online store screens in jsdom against the fake theme (docs/tasks/P3-06a-themes-editor.md):
// the themes screen (93) before and after publishing, and the editor (19): texts per store
// language, promises, the featured collection, the colour, images, saving with the frame
// reloaded, publishing with the history, refusals, and a person who can only view.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog, stubUploads } from './fake-catalog.ts';
import { fakeOnlineStore, resetFakeOnlineStore } from './fake-online-store.ts';

const THEMES = '/s/store-done/online-store';
const EDITOR = '/s/store-done/online-store/themes/editor';

beforeEach(() => {
  resetFakeOnlineStore();
  fakeCatalog.collections = [
    { id: 'c-new', title: 'New Arrivals', kind: 'manual', productIds: [] },
  ];
  stubApi({ signedIn: true });
  stubUploads();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * Opens a section of the editor.
 *
 * @param name - The section's name.
 */
async function openSection(name: string): Promise<void> {
  const sections = await screen.findByRole('navigation', { name: 'Sections' });
  await userEvent.click(within(sections).getByRole('button', { name }));
}

/**
 * The last settings the editor saved.
 *
 * @returns The settings.
 */
function readLastSave(): Record<string, unknown> {
  return fakeOnlineStore.saves.at(-1) as Record<string, unknown>;
}

describe('the themes screen (93)', () => {
  it('shows a theme never published, and the live version with unsaved work later', async () => {
    renderAdmin(THEMES);
    expect(
      await screen.findByRole('heading', { name: 'Online store', level: 1 }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Not published yet · No draft saved yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Customize' })).toHaveAttribute(
      'href',
      '/s/store-done/online-store/themes/editor',
    );
    cleanup();

    Object.assign(fakeOnlineStore, {
      publishedVersion: 2,
      unpublishedChanges: true,
      updatedAt: '2026-12-18T10:00:00.000Z',
    });
    renderAdmin(THEMES);
    expect(await screen.findByText(/^Version 2 · Draft saved/u)).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText('Unpublished changes')).toBeInTheDocument();
  });
});

describe('the theme editor (19)', () => {
  it('saves texts in each store language, reloads the frame and publishes', async () => {
    renderAdmin(EDITOR);
    await openSection('Announcement bar');
    const text = await screen.findByLabelText('Text');
    // The store's own language (Arabic) is edited first.
    await userEvent.type(text, 'توصيل مجاني');
    expect(screen.getAllByText('Unsaved changes').length).toBeGreaterThan(0);
    await userEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Editing language' })).getByRole('radio', {
        name: 'English',
      }),
    );
    const english = screen.getByLabelText('Text');
    expect(english).toHaveValue('');
    await userEvent.type(english, 'Free delivery');

    const frame = await screen.findByTitle('Store preview with the draft');
    expect(frame.getAttribute('src')).toBe(
      'https://odeh-home.zkzok.test/en/?preview_theme=v1.store.1.sig',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(readLastSave()).toEqual({
      announcement: { text: { ar: 'توصيل مجاني', en: 'Free delivery' } },
    });
    // The same address, a new frame: the draft shows after every save.
    await waitFor(() => {
      expect(screen.getByTitle('Store preview with the draft')).not.toBe(frame);
    });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Version 1 is live')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Version history' }));
    expect(await screen.findByText('Version 1')).toBeInTheDocument();
    expect(screen.getByText(/Huda Saleh/u)).toBeInTheDocument();
  });

  it('edits promises, the featured collection, the colour and images', async () => {
    renderAdmin(EDITOR);
    await openSection('Store promises');
    for (let count = 0; count < 4; count += 1) {
      await userEvent.click(await screen.findByRole('button', { name: 'Add a promise' }));
    }
    expect(screen.queryByRole('button', { name: 'Add a promise' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove promise 4' }));
    const first = screen.getByRole('group', { name: 'Promise 1' });
    await userEvent.click(within(first).getByRole('combobox', { name: 'Icon' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Cash on delivery' }));
    await userEvent.type(within(first).getByLabelText('Title'), 'الدفع عند الاستلام');

    await openSection('Featured products');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Collection' }));
    await userEvent.click(await screen.findByRole('option', { name: 'New Arrivals' }));

    await openSection('Colours');
    const hex = await screen.findByPlaceholderText('#000000');
    await userEvent.type(hex, '#12');
    await userEvent.clear(hex);
    await userEvent.type(hex, '#1D4ED8');

    await openSection('Hero banner');
    await userEvent.click(await screen.findByRole('button', { name: 'Upload image' }));
    const file = new File(['image'], 'hero.png', { type: 'image/png' });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('missing file input');
    await userEvent.upload(input, file);
    expect(await screen.findByRole('button', { name: 'Change' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Draft saved');
    const saved = readLastSave();
    expect(saved['values']).toEqual([
      { icon: 'cash', title: { ar: 'الدفع عند الاستلام' } },
      { icon: 'truck' },
      { icon: 'truck' },
    ]);
    expect(saved['featured']).toEqual({ collection: 'new-arrivals' });
    expect(saved['accent']).toBe('#1d4ed8');
    expect(saved['hero']).toEqual({ imageId: expect.any(String) as unknown });

    // The image comes off, the colour is cleared, the newest products come back.
    await userEvent.click(screen.getByRole('button', { name: 'Remove image' }));
    await openSection('Colours');
    await userEvent.clear(await screen.findByPlaceholderText('#000000'));
    await openSection('Featured products');
    await userEvent.click(await screen.findByRole('combobox', { name: 'Collection' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Newest products' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(fakeOnlineStore.saves).toHaveLength(2);
    });
    expect(readLastSave()['accent']).toBeUndefined();
    expect(readLastSave()['featured']).toBeUndefined();
    expect(readLastSave()['hero']).toBeUndefined();
  });

  it('shows the phone size, a saved image, and the field the platform refused', async () => {
    fakeOnlineStore.settings = { hero: { imageId: 'img-hero' } };
    fakeOnlineStore.refuseSave = 'hero.heading';
    renderAdmin(EDITOR);
    // The saved image shows by its thumbnail and file name.
    expect(await screen.findByText('img-hero.png')).toBeInTheDocument();
    expect(
      document.querySelector('img[src="http://images.test/img-hero-128.webp"]'),
    ).not.toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Phone' }));
    expect(await screen.findByTitle('Store preview with the draft')).toHaveStyle({
      maxWidth: '390px',
    });

    await userEvent.type(screen.getByLabelText('Heading'), 'Summer');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('hero.heading')).toBeInTheDocument();

    fakeOnlineStore.refuseSave = null;
    fakeOnlineStore.refusePublish = true;
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(screen.getAllByText(/could not be saved/u)).toHaveLength(2);
    });
    // Publishing saves the unsaved work first.
    expect(readLastSave()).toEqual({
      hero: { imageId: 'img-hero', heading: { ar: 'Summer' } },
    });
  });

  it('lets a person who can only view read the theme, not change it', async () => {
    fakeOnlineStore.level = 'view';
    fakeOnlineStore.settings = { announcement: { text: { ar: 'مرحبا' } } };
    renderAdmin(EDITOR);
    expect(
      await screen.findByText('You can view the theme. Ask the owner for access to change it.'),
    ).toBeInTheDocument();
    await openSection('Announcement bar');
    expect(await screen.findByLabelText('Text')).toBeDisabled();
    expect(screen.getByLabelText('Text')).toHaveValue('مرحبا');
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    await openSection('Store promises');
    expect(screen.queryByRole('button', { name: 'Add a promise' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Version history' }));
    expect(await screen.findByText('Nothing published yet')).toBeInTheDocument();
  });
});
