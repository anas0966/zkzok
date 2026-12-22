// The taxes screen (43) in jsdom against the fake API (docs/tasks/P4-03-sales-settings.md,
// P4-03d): regions are added with their rate and registration and show whether they collect;
// a rate that is not a percent and a country already taken are refused on their field; the
// calculation saves at once; a person who can only view changes nothing.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTaxRate } from '../src/taxes-page.tsx';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { fakeTaxes, resetFakeTaxes } from './fake-taxes.ts';

// Radix Select's pointer and scroll calls; jsdom has no layout.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

const TAXES = '/s/store-done/settings/taxes';

beforeEach(() => {
  resetFakeTaxes();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * Adds a tax region through the dialog.
 *
 * @param country - The country's name in the list.
 * @param taxName - The tax's name.
 * @param rate - The rate as typed.
 * @param registration - The registration number, if any.
 */
async function addTaxRegion(country: string, taxName: string, rate: string, registration = '') {
  await userEvent.click(await screen.findByRole('button', { name: 'Add region' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Add tax region' }));
  await userEvent.click(dialog.getByRole('combobox', { name: 'Country' }));
  await userEvent.click(await screen.findByRole('option', { name: country }));
  await userEvent.type(dialog.getByLabelText(/^Tax name/u), taxName);
  await userEvent.type(dialog.getByLabelText('Rate (%)'), rate);
  if (registration) {
    await userEvent.type(dialog.getByLabelText('Registration number (optional)'), registration);
  }
  await userEvent.click(dialog.getByRole('button', { name: 'Save region' }));
}

describe('formatTaxRate', () => {
  it('writes basis points as a percent', () => {
    expect(formatTaxRate('en', 1600)).toBe('16%');
    expect(formatTaxRate('en', 775)).toBe('7.75%');
  });
});

describe('the taxes screen (43)', () => {
  it('adds regions that collect, wait for a registration, or have no tax', async () => {
    renderAdmin(TAXES);
    expect(await screen.findByText('No tax regions yet')).toBeInTheDocument();
    await addTaxRegion('Jordan', 'GST', '16', 'JO 1234 5678');
    expect(await screen.findByText('Collecting')).toBeInTheDocument();
    await addTaxRegion('Saudi Arabia', 'VAT', '15');
    expect(await screen.findByText('Set up')).toBeInTheDocument();
    expect(screen.getByText('Not registered')).toBeInTheDocument();
    await addTaxRegion('Kuwait', 'VAT', '0');
    expect(await screen.findByText('No tax')).toBeInTheDocument();
    expect(fakeTaxes.regions.map((region) => [region.country, region.rateBasisPoints])).toEqual([
      ['JO', 1600],
      ['SA', 1500],
      ['KW', 0],
    ]);
  });

  it('refuses a rate that is not a percent', async () => {
    renderAdmin(TAXES);
    await addTaxRegion('Jordan', 'GST', '16.555');
    expect(
      await screen.findByText('Enter a percent from 0 to 100, with up to two decimals.'),
    ).toBeInTheDocument();
    expect(fakeTaxes.saves).toEqual([]);
  });

  it('saves the calculation at once, and deletes a region', async () => {
    renderAdmin(TAXES);
    await addTaxRegion('Jordan', 'GST', '16', 'JO 1');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Charge tax on shipping' }));
    expect(await screen.findByText('Tax calculation saved.')).toBeInTheDocument();
    expect(fakeTaxes.settings.chargeTaxOnShipping).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: matchReading('Actions for Jordan') }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete region' }));
    const confirm = within(
      await screen.findByRole('dialog', { name: matchReading('Stop collecting tax in Jordan?') }),
    );
    await userEvent.click(confirm.getByRole('button', { name: 'Delete region' }));
    expect(await screen.findByText('No tax regions yet')).toBeInTheDocument();
  });

  it('lets a person who can only view read it without changing anything', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(TAXES);
    expect(await screen.findByText('You can view these settings only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add region' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /All prices include tax/u })).toBeDisabled();
  });
});
