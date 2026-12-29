// The search synonyms screen (97b/97c) in jsdom against the fake API
// (docs/tasks/P5-11-arabic-search.md): groups listed as chips under the "Search" tab with the
// note on what search matches by itself, a group added word by word with a refusal explained,
// edited, deleted, and a person who can only view.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeOnlineStore, resetFakeOnlineStore } from './fake-online-store.ts';

const SEARCH = '/s/store-done/online-store/search';

beforeEach(() => {
  resetFakeOnlineStore();
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * Opens the add dialog.
 *
 * @returns The dialog.
 */
async function openAddDialog(): Promise<HTMLElement> {
  const [add] = await screen.findAllByRole('button', { name: 'Add synonyms' });
  if (!add) throw new Error('missing Add synonyms');
  await userEvent.click(add);
  return screen.findByRole('dialog', { name: 'Add synonyms' });
}

describe('the search synonyms screen (97b)', () => {
  it('lists each group’s words under the Search tab, with what search already matches', async () => {
    fakeOnlineStore.synonyms = [
      { id: 's1', words: ['جاكيت', 'jacket', 'معطف'], updatedAt: '2026-12-22T10:00:00.000Z' },
    ];
    renderAdmin(SEARCH);
    const table = await screen.findByRole('region', { name: 'Search' });
    const row = within(table).getByRole('row', { name: /jacket/u });
    for (const word of ['جاكيت', 'jacket', 'معطف']) {
      expect(within(row).getByText(word)).toBeInTheDocument();
    }
    expect(within(row).getByText('Dec 22')).toBeInTheDocument();
    expect(screen.getByText('Arabic spellings already find each other')).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Online store sections' });
    expect(within(sections).getByRole('link', { name: 'Search' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('adds a group word by word, explaining words that are not enough', async () => {
    renderAdmin(SEARCH);
    expect(await screen.findByText('No synonyms yet')).toBeInTheDocument();
    let dialog = await openAddDialog();
    const save = within(dialog).getByRole('button', { name: 'Save synonyms' });
    await userEvent.type(within(dialog).getByLabelText('Words'), 'كوتشي{Enter}');
    // One word is not a group.
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Words'), 'sneakers{Enter}');
    await userEvent.click(
      within(dialog).getByRole('button', { name: matchReading('Remove sneakers') }),
    );
    await userEvent.type(within(dialog).getByLabelText('Words'), 'كوتشي,');
    expect(save).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Words'), 'حذاء رياضي{Enter}');
    await userEvent.click(save);
    expect(await screen.findByText('Synonyms added.')).toBeInTheDocument();
    expect(fakeOnlineStore.synonyms.map((group) => group.words)).toEqual([['كوتشي', 'حذاء رياضي']]);

    // The platform refuses words it takes as one (case aside); the dialog says why.
    dialog = await openAddDialog();
    await userEvent.type(within(dialog).getByLabelText('Words'), 'a{Enter}A{Enter}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save synonyms' }));
    expect(
      await within(dialog).findByText('Enter 2 to 20 different words, each up to 60 characters.'),
    ).toBeInTheDocument();
  });

  it('edits a group and deletes it', async () => {
    fakeOnlineStore.synonyms = [
      { id: 's1', words: ['شنطة', 'bag'], updatedAt: '2026-12-12T10:00:00.000Z' },
    ];
    renderAdmin(SEARCH);
    await userEvent.click(
      await screen.findByRole('button', { name: matchReading('Actions for شنطة · bag') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit synonyms' });
    await userEvent.type(within(dialog).getByLabelText('Words'), 'حقيبة{Enter}');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save synonyms' }));
    expect(await screen.findByText('Synonyms saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.synonyms[0]?.words).toEqual(['شنطة', 'bag', 'حقيبة']);

    await userEvent.click(
      await screen.findByRole('button', { name: matchReading('Actions for شنطة · bag · حقيبة') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const confirm = await screen.findByRole('dialog', { name: 'Delete this synonym group?' });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete group' }));
    expect(await screen.findByText('1 synonym group deleted')).toBeInTheDocument();
    expect(fakeOnlineStore.synonyms).toEqual([]);
  });

  it('lets a person who can only view read the synonyms', async () => {
    fakeOnlineStore.level = 'view';
    fakeOnlineStore.synonyms = [
      { id: 's1', words: ['عباية', 'abaya'], updatedAt: '2026-12-18T10:00:00.000Z' },
    ];
    renderAdmin(SEARCH);
    expect(await screen.findByText('You can view the synonyms only.')).toBeInTheDocument();
    expect(screen.getByText('abaya')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add synonyms' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Select all synonym groups' }),
    ).not.toBeInTheDocument();
  });
});
