// The payments (40) and checkout (41) screens in jsdom against the fake API
// (docs/tasks/P4-03-sales-settings.md, P4-03b): cash on delivery switches at once; turning
// bank transfer on asks for its details; a wrong IBAN is refused on its field and a saved one
// is only shown masked; the checkout settings save from the unsaved changes bar; a person who
// can only view changes nothing.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { addFakeConnection, addFakeInstallation, resetFakeApps } from './fake-apps.ts';
import { fakeSales, resetFakeSales } from './fake-sales.ts';
import { convertBankDetailsToInput } from '../src/payments-page.tsx';

const PAYMENTS = '/s/store-done/settings/payments';
const CHECKOUT = '/s/store-done/settings/checkout';

beforeEach(() => {
  resetFakeSales();
  resetFakeApps();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('convertBankDetailsToInput', () => {
  it('keeps the saved IBAN when the field is empty, and clears an empty alias', () => {
    expect(
      convertBankDetailsToInput(
        {
          bankName: ' Arab Bank ',
          accountHolder: 'Rana',
          iban: '',
          cliqAlias: '',
          cancelAfterDays: '5',
        },
        true,
      ),
    ).toEqual({
      enabled: true,
      bankName: 'Arab Bank',
      accountHolder: 'Rana',
      cliqAlias: null,
      cancelAfterDays: 5,
    });
  });
});

describe('the payments screen (40)', () => {
  it('switches cash on delivery on at once', async () => {
    renderAdmin(PAYMENTS);
    await userEvent.click(await screen.findByRole('switch', { name: 'Cash on delivery (COD)' }));
    expect(await screen.findByText('Payments saved.')).toBeInTheDocument();
    expect(fakeSales.saves).toEqual([{ codEnabled: true }]);
    expect(screen.getByRole('switch', { name: 'Cash on delivery (COD)' })).toBeChecked();
  });

  it('shows each card payment app’s state, opening its page (P5-05, P5-06)', async () => {
    addFakeInstallation('stripe');
    addFakeConnection('stripe');
    addFakeInstallation('tap', [{ area: 'orders', level: 'edit' }]);
    renderAdmin(PAYMENTS);
    const stripe = (await screen.findByText('Stripe')).closest<HTMLElement>('div.flex');
    expect(stripe).not.toBeNull();
    if (stripe) {
      expect(within(stripe).getByText('Connected')).toBeInTheDocument();
      expect(within(stripe).getByText('Test mode')).toBeInTheDocument();
    }
    expect(screen.getByText('Needs approval')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Install app' })).toHaveAttribute(
      'href',
      '/s/store-done/apps/paypal',
    );
    expect(screen.getAllByRole('link', { name: 'Manage' })).toHaveLength(2);
    // Shipping apps are not payment methods.
    expect(screen.queryByText('Aramex')).not.toBeInTheDocument();
  });

  it('tells a payment app not connected, refused, or not charging in the store’s currency (P5-06)', async () => {
    addFakeInstallation('stripe');
    addFakeInstallation('paypal');
    addFakeConnection('paypal', { currencies: ['USD', 'EUR'], mode: 'live' });
    addFakeInstallation('tap');
    addFakeConnection('tap', { status: 'error', problem: 'invalid', mode: 'live' });
    renderAdmin(PAYMENTS);
    expect(await screen.findByText('Installed · not connected')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Connect' })).toHaveAttribute(
      'href',
      '/s/store-done/apps/stripe',
    );
    expect(screen.getByText('Currency not supported')).toBeInTheDocument();
    expect(screen.getByText('Connection error')).toBeInTheDocument();
    expect(screen.queryByText('Test mode')).not.toBeInTheDocument();
  });

  it('asks for bank details before turning bank transfer on, and refuses a wrong IBAN', async () => {
    renderAdmin(PAYMENTS);
    await userEvent.click(await screen.findByRole('switch', { name: 'Bank transfer' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Bank transfer details' }));
    await userEvent.type(dialog.getByLabelText('Bank name'), 'Arab Bank');
    await userEvent.type(dialog.getByLabelText('Account holder'), 'Urban Threads LLC');
    await userEvent.type(dialog.getByLabelText('IBAN'), 'JO94 CBJO 0010 0000 0000 0131 0003 03');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Check the IBAN: the number is not valid.')).toBeInTheDocument();
    await userEvent.clear(dialog.getByLabelText('IBAN'));
    await userEvent.type(dialog.getByLabelText('IBAN'), 'JO94 CBJO 0010 0000 0000 0131 0003 02');
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(matchReading('Arab Bank •••• 0302'))).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Bank transfer' })).toBeChecked();
    // The full IBAN is never shown again.
    expect(screen.queryByText(/0131/u)).not.toBeInTheDocument();
  });

  it('lets a person who can only view read it without changing anything', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(PAYMENTS);
    expect(await screen.findByText('You can view these settings only.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Cash on delivery (COD)' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
  });
});

describe('the checkout screen (41)', () => {
  it('saves its choices from the unsaved changes bar', async () => {
    renderAdmin(CHECKOUT);
    await userEvent.click(await screen.findByRole('radio', { name: /Guest checkout only/u }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Order notes/u }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Checkout settings saved.')).toBeInTheDocument();
    expect(fakeSales.saves.at(-1)).toMatchObject({ customerAccounts: 'guest', orderNotes: false });
  });
});
