// The apps screens in jsdom against the fake API (docs/tasks/P5-02-apps-foundation.md): the App
// Store's search and categories (24); an app's page and its install dialog with what it can
// access (25); the installed apps with a wider request to approve and removal (108); a
// person who can only view installs nothing; every app has its texts in both languages.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import appsAr from '../messages/apps/ar.json' with { type: 'json' };
import appsEn from '../messages/apps/en.json' with { type: 'json' };
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { FAKE_APP_LISTINGS, addFakeInstallation, fakeApps, resetFakeApps } from './fake-apps.ts';
import { fakeCatalog } from './fake-catalog.ts';

beforeEach(() => {
  resetFakeApps();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the App Store (24)', () => {
  it('lists the apps, searches them and filters a category', async () => {
    renderAdmin('/s/store-done/apps');
    expect(await screen.findByRole('heading', { level: 1, name: 'App Store' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(6);
    await userEvent.type(screen.getByRole('searchbox', { name: /Search apps/u }), 'dhl');
    expect(await screen.findByRole('link', { name: /DHL/u })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    await userEvent.clear(screen.getByRole('searchbox', { name: /Search apps/u }));
    await userEvent.click(screen.getByRole('radio', { name: 'Payments' }));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('Stripe'),
      expect.stringContaining('PayPal'),
      expect.stringContaining('Tap'),
    ]);
  });
});

describe('an app’s page (25)', () => {
  it('installs the app after showing what it can access', async () => {
    renderAdmin('/s/store-done/apps/dhl');
    await userEvent.click(await screen.findByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog', { name: matchReading('Install DHL') });
    expect(within(dialog).getByText('Change orders')).toBeInTheDocument();
    expect(within(dialog).getByText('Read locations')).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Install app' }));
    expect(await screen.findByText(matchReading('DHL is installed.'))).toBeInTheDocument();
    expect(fakeApps.installs).toEqual(['dhl']);
    expect(await screen.findByText('Installed')).toBeInTheDocument();
  });

  it('says a payments app waits for the business’s verification', async () => {
    renderAdmin('/s/store-done/apps/stripe');
    await userEvent.click(await screen.findByRole('button', { name: 'Install' }));
    const dialog = await screen.findByRole('dialog', { name: matchReading('Install Stripe') });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Install app' }));
    expect(
      await screen.findByText('Verify your business before taking payments.', { exact: true }),
    ).toBeInTheDocument();
    expect(fakeApps.installs).toEqual([]);
  });

  it('offers no install to a person who can only view', async () => {
    fakeCatalog.level = 'view';
    renderAdmin('/s/store-done/apps/tap');
    expect(await screen.findByRole('heading', { level: 1, name: 'Tap' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Install' })).toBeNull();
  });
});

describe('the installed apps (108)', () => {
  it('approves a wider request and uninstalls an app', async () => {
    addFakeInstallation('stripe', [{ area: 'customers', level: 'view' }]);
    addFakeInstallation('aramex');
    renderAdmin('/s/store-done/apps/installed');
    expect(await screen.findByText(matchReading('Stripe wants new access'))).toBeInTheDocument();
    expect(screen.getByText('Updated permissions')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Review permissions' }));
    const review = await screen.findByRole('dialog', {
      name: matchReading('New access for Stripe'),
    });
    expect(within(review).getByText('Read customers')).toBeInTheDocument();
    await userEvent.click(within(review).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(matchReading('Stripe has the new access.'))).toBeInTheDocument();
    expect(fakeApps.approvals).toEqual(['stripe']);

    await userEvent.click(
      screen.getByRole('button', { name: matchReading('More actions for Aramex') }),
    );
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Uninstall' }));
    const confirm = await screen.findByRole('dialog', { name: matchReading('Uninstall Aramex?') });
    await userEvent.click(within(confirm).getByRole('button', { name: 'Uninstall' }));
    expect(await screen.findByText(matchReading('Aramex is uninstalled.'))).toBeInTheDocument();
    expect(fakeApps.removals).toEqual(['aramex']);
  });

  it('says how to start when nothing is installed', async () => {
    renderAdmin('/s/store-done/apps/installed');
    expect(await screen.findByText('No apps yet')).toBeInTheDocument();
  });
});

describe('the apps’ texts', () => {
  it('has every app’s summary and description in both languages', () => {
    for (const { id } of FAKE_APP_LISTINGS) {
      for (const part of ['summary', 'about']) {
        const key = `apps.app.${id}.${part}`;
        expect(appsEn).toHaveProperty([key]);
        expect(appsAr).toHaveProperty([key]);
      }
    }
  });
});
