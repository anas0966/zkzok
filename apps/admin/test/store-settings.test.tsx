// The redirects (97) and preferences (98) screens in jsdom against the fake API
// (docs/tasks/P3-06d-redirects-preferences.md): redirects listed with their visits and source,
// created with a refused path explained, deleted, imported from a CSV with a report, and the
// automatic switch; the home page's listing with its counts, the password protection with its
// checks (the password is never shown), and a person who can only view.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './editor-setup.ts';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { createFakeRedirect, fakeOnlineStore, resetFakeOnlineStore } from './fake-online-store.ts';

const REDIRECTS = '/s/store-done/online-store/redirects';
const PREFERENCES = '/s/store-done/online-store/preferences';

beforeEach(() => {
  resetFakeOnlineStore();
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the redirects screen (97)', () => {
  it('lists redirects with their visits and source', async () => {
    fakeOnlineStore.redirects = [
      createFakeRedirect({
        id: 'r1',
        fromPath: '/products/old-shirt',
        toPath: '/products/linen-shirt',
        source: 'automatic',
        visits: 12,
      }),
    ];
    renderAdmin(REDIRECTS);
    const table = await screen.findByRole('region', { name: 'Redirects' });
    const row = within(table).getByRole('row', { name: /old-shirt/u });
    expect(within(row).getByText('/products/linen-shirt')).toBeInTheDocument();
    expect(within(row).getByText('12')).toBeInTheDocument();
    expect(within(row).getByText('Automatic')).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Online store sections' });
    expect(within(sections).getByRole('link', { name: 'Redirects' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('creates a redirect, explaining a path that has one already', async () => {
    fakeOnlineStore.redirects = [createFakeRedirect({ id: 'r1', fromPath: '/sale' })];
    renderAdmin(REDIRECTS);
    const [create] = await screen.findAllByRole('button', { name: 'Create redirect' });
    if (!create) throw new Error('missing Create redirect');
    await userEvent.click(create);
    const dialog = await screen.findByRole('dialog', { name: 'Create redirect' });
    await userEvent.type(within(dialog).getByLabelText('From path'), '/sale');
    await userEvent.type(within(dialog).getByLabelText('To'), '/collections/sale');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save redirect' }));
    expect(
      await within(dialog).findByText('This path already has a redirect.'),
    ).toBeInTheDocument();

    await userEvent.clear(within(dialog).getByLabelText('From path'));
    await userEvent.type(within(dialog).getByLabelText('From path'), '/shop/summer');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save redirect' }));
    expect(await screen.findByText('Redirect created.')).toBeInTheDocument();
    expect(await screen.findByRole('row', { name: /shop\/summer/u })).toBeInTheDocument();
  });

  it('deletes the chosen redirects', async () => {
    fakeOnlineStore.redirects = [
      createFakeRedirect({ id: 'r1', fromPath: '/a' }),
      createFakeRedirect({ id: 'r2', fromPath: '/b' }),
    ];
    renderAdmin(REDIRECTS);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all redirects' }));
    const bulk = screen.getByRole('region', { name: 'Selected redirects' });
    await userEvent.click(within(bulk).getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 redirects?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete 2 redirects' }));
    expect(await screen.findByText('2 redirects deleted')).toBeInTheDocument();
    expect(fakeOnlineStore.redirects).toEqual([]);
  });

  it('imports a CSV and reports the refused lines by the file’s numbering', async () => {
    renderAdmin(REDIRECTS);
    const [open] = await screen.findAllByRole('button', { name: 'Import CSV' });
    if (!open) throw new Error('missing Import CSV');
    await userEvent.click(open);
    const dialog = await screen.findByRole('dialog', { name: 'Import redirects' });
    const file = new File(
      ['\uFEFFfrom,to\r\n/old-a,/new-a\r\n"no-slash","/x"\r\n/old-b,"https://example.com/b,c"\r\n'],
      'redirects.csv',
      { type: 'text/csv' },
    );
    await userEvent.upload(within(dialog).getByLabelText('File'), file);
    const report = await within(dialog).findByRole('status');
    expect(within(report).getByText(matchReading('2 added and 0 updated.'))).toBeInTheDocument();
    expect(within(report).getByText(matchReading('Line 3: the old path'))).toBeInTheDocument();
    expect(fakeOnlineStore.redirectImports[0]).toEqual([
      { from: '/old-a', to: '/new-a' },
      { from: 'no-slash', to: '/x' },
      { from: '/old-b', to: 'https://example.com/b,c' },
    ]);
  });

  it('saves the automatic redirect switch at once', async () => {
    renderAdmin(REDIRECTS);
    const toggle = await screen.findByRole('switch', {
      name: 'Redirect automatically when a product’s address changes',
    });
    await vi.waitFor(() => {
      expect(toggle).toBeEnabled();
    });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(await screen.findByText('Setting saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([{ autoRedirect: false }]);
  });

  it('lets a person who can only view read the redirects', async () => {
    fakeOnlineStore.level = 'view';
    fakeOnlineStore.redirects = [createFakeRedirect({ id: 'r1', fromPath: '/a' })];
    renderAdmin(REDIRECTS);
    expect(await screen.findByText('You can view the redirects only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create redirect' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('checkbox', { name: 'Select all redirects' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('switch', {
        name: 'Redirect automatically when a product’s address changes',
      }),
    ).toBeDisabled();
  });
});

describe('the preferences screen (98)', () => {
  it('saves the home page’s listing in each language, only what changed', async () => {
    renderAdmin(PREFERENCES);
    const title = await screen.findByLabelText('Page title');
    await userEvent.type(title, 'ملابس كتان');
    expect(screen.getByText(matchReading('10 of 70 characters'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'English' }));
    await userEvent.type(screen.getByLabelText('Page title'), 'Linen clothes');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([
      { homeTitle: { ar: 'ملابس كتان', en: 'Linen clothes' } },
    ]);
  });

  it('turns on the password protection only with a valid password', async () => {
    renderAdmin(PREFERENCES);
    await userEvent.click(
      await screen.findByRole('switch', { name: 'Turn on password protection' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a password of 8 to 100 characters.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([]);

    await userEvent.type(screen.getByLabelText('Password'), 'opening-day');
    await userEvent.type(screen.getByLabelText('Message to visitors'), 'نفتح قريبًا');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([
      { passwordMessage: { ar: 'نفتح قريبًا' }, passwordEnabled: true, password: 'opening-day' },
    ]);
    // The password is never shown back: the field empties, and says one is set.
    expect(await screen.findByText(/A password is set/u)).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByText('The store is password protected')).toBeInTheDocument();
  });

  it('removes the share image', async () => {
    fakeOnlineStore.preferences = {
      ...fakeOnlineStore.preferences,
      shareImage: {
        id: 'img-share',
        fileName: 'share.png',
        width: 1200,
        height: 628,
        ready: true,
        url: 'http://images.test/share.webp',
      },
    };
    renderAdmin(PREFERENCES);
    expect(await screen.findByAltText('The current share image')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([{ shareImageId: null }]);
  });

  it('adds a tracker only with an id of its format, and turns another off (P3-06e)', async () => {
    fakeOnlineStore.preferences = {
      ...fakeOnlineStore.preferences,
      trackers: [{ provider: 'meta', trackerId: '441023567890123', enabled: true }],
    };
    renderAdmin(PREFERENCES);
    const list = await screen.findByRole('list', { name: 'Tracking & pixels' });
    expect(within(list).getByText('Meta Pixel')).toBeInTheDocument();
    await userEvent.click(
      within(list).getByRole('switch', { name: matchReading('Run Meta Pixel') }),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add pixel' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add pixel' });
    expect(within(dialog).getByText(matchReading('For example: G-8XK2PQ4LMN'))).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText('ID'), 'UA-1234-1');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(within(dialog).getByText(/doesn’t match the tool’s format/u)).toBeInTheDocument();
    await userEvent.clear(within(dialog).getByLabelText('ID'));
    await userEvent.type(within(dialog).getByLabelText('ID'), 'G-8XK2PQ4LMN');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(within(list).getByText('Google Analytics 4')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Preferences saved.')).toBeInTheDocument();
    expect(fakeOnlineStore.preferenceSaves).toEqual([
      {
        trackers: [
          { provider: 'meta', trackerId: '441023567890123', enabled: false },
          { provider: 'ga4', trackerId: 'G-8XK2PQ4LMN', enabled: true },
        ],
      },
    ]);
  });

  it('lets a person who can only view read the preferences', async () => {
    fakeOnlineStore.level = 'view';
    renderAdmin(PREFERENCES);
    expect(await screen.findByText('You can view the preferences only.')).toBeInTheDocument();
    expect(screen.getByLabelText('Page title')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Upload image' })).not.toBeInTheDocument();
  });
});
