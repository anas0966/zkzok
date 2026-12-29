// The apps screens in jsdom against the fake API (docs/tasks/P5-02-apps-foundation.md,
// P5-06-payment-apps.md): the App Store's search and categories (24); an app's page and its
// install dialog with what it can access (25); an installed payment app's connect screen with
// its keys, their refusals, the webhook and disconnecting (25b, 25c); the installed apps with
// a wider request to approve and removal (108); a person who can only view installs and
// connects nothing; every app has its texts in both languages.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import appsAr from '../messages/apps/ar.json' with { type: 'json' };
import appsEn from '../messages/apps/en.json' with { type: 'json' };
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import {
  FAKE_APP_LISTINGS,
  addFakeConnection,
  addFakeInstallation,
  fakeApps,
  resetFakeApps,
} from './fake-apps.ts';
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
    expect(screen.getAllByRole('listitem')).toHaveLength(7);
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
    await userEvent.click(screen.getByRole('radio', { name: 'Messaging' }));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringContaining('WhatsApp Business'),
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
    // A shipping app is then connected with the merchant's own carrier keys (25b, P5-08).
    expect(
      await screen.findByText(matchReading('DHL ships your orders with your own account')),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Account number')).toBeInTheDocument();
    expect(screen.getByLabelText('API key')).toBeInTheDocument();
    expect(screen.getByText('What it does for your store')).toBeInTheDocument();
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

describe('connecting a payment app (25b, 25c)', () => {
  it('refuses a key of the other mode, then connects with test keys and keeps the secret hidden', async () => {
    addFakeInstallation('stripe');
    renderAdmin('/s/store-done/apps/stripe');
    expect(await screen.findByText('Not connected', { exact: true })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Publishable key'), 'pk_test_51abc');
    await userEvent.type(screen.getByLabelText('Secret key'), 'sk_live_FAKE51abcd4f2a');
    await userEvent.click(screen.getByRole('button', { name: 'Save and check keys' }));
    expect(
      await screen.findByText('These keys are of the other mode. Nothing was saved.'),
    ).toBeInTheDocument();
    expect(screen.getByText(matchReading('This key doesn’t match Test mode.'))).toBeInTheDocument();
    expect(fakeApps.connections).toEqual([]);
    await userEvent.clear(screen.getByLabelText('Secret key'));
    await userEvent.type(screen.getByLabelText('Secret key'), 'sk_test_FAKE51abcd4f2a');
    await userEvent.click(screen.getByRole('button', { name: 'Save and check keys' }));
    expect(await screen.findByText('You’re in test mode')).toBeInTheDocument();
    expect(screen.getByText('Connected', { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText(
        matchReading('Saved encrypted · ends in 4f2a. Paste a new one to replace it.'),
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Secret key')).toHaveValue('');
    expect(fakeApps.connects.at(-1)).toEqual({
      publishableKey: 'pk_test_51abc',
      secretKey: 'sk_test_FAKE51abcd4f2a',
    });
    expect(
      screen.getByText('https://api.zkzok.test/payments/v1/webhooks/stripe/store-done'),
    ).toBeInTheDocument();
    expect(screen.getByText('Supported')).toBeInTheDocument();
  });

  it('says what a refused key and an empty field mean, with PayPal’s own fields', async () => {
    addFakeInstallation('paypal');
    renderAdmin('/s/store-done/apps/paypal');
    await userEvent.click(await screen.findByRole('button', { name: 'Save and check keys' }));
    expect(await screen.findByText('Paste this key.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Client ID'), 'AbC');
    await userEvent.type(screen.getByLabelText('Secret'), 'reject_test_1');
    await userEvent.click(screen.getByRole('button', { name: 'Save and check keys' }));
    expect(
      await screen.findByText(matchReading('PayPal didn’t accept these keys. Nothing was saved.')),
    ).toBeInTheDocument();
    // PayPal does not charge in the store's currency.
    expect(screen.getByText('Not supported')).toBeInTheDocument();
  });

  it('shows a refused connection, saves new keys keeping the secret, and disconnects', async () => {
    addFakeInstallation('tap');
    addFakeConnection('tap', {
      status: 'error',
      problem: 'invalid',
      lastEvent: { type: 'charge.captured', receivedAt: '2026-12-26T11:00:00.000Z' },
    });
    renderAdmin('/s/store-done/apps/tap');
    expect(
      await screen.findByText(matchReading('Tap no longer accepts these keys')),
    ).toBeInTheDocument();
    expect(screen.getByText('Receiving events')).toBeInTheDocument();
    expect(screen.getByText(/charge\.captured/u)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save and check keys' }));
    expect(await screen.findByText(matchReading('Tap is connected.'))).toBeInTheDocument();
    expect(fakeApps.connects.at(-1)).toEqual({ publishableKey: 'pk_test_51Nx', secretKey: '' });
    await userEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const dialog = await screen.findByRole('dialog', { name: matchReading('Disconnect Tap?') });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('Not connected', { exact: true })).toBeInTheDocument();
    expect(fakeApps.connections).toEqual([]);
  });

  it('lets a person who can only view read the connection, not change it', async () => {
    fakeCatalog.level = 'view';
    addFakeInstallation('stripe');
    addFakeConnection('stripe');
    renderAdmin('/s/store-done/apps/stripe');
    expect(await screen.findByText('Connected', { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save and check keys' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check connection' })).toBeNull();
    expect(screen.getByLabelText('Secret key')).toBeDisabled();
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
