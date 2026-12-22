// The shipping screen (42) and zone editor (121) in jsdom against the fake API
// (docs/tasks/P4-03-sales-settings.md, P4-03c): a zone is added with rates and shown with its
// conditions and prices; a destination another zone covers is refused on its field; cash on
// delivery switches per zone; a zone is deleted; a person who can only view changes nothing.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { convertShippingZoneFormToInput, convertShippingZoneToForm } from '../src/shipping-form.ts';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { fakeShipping, resetFakeShipping } from './fake-shipping.ts';

const SHIPPING = '/s/store-done/settings/shipping';

beforeEach(() => {
  resetFakeShipping();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * Adds the zone "Jordan" with a standard rate through the dialog.
 *
 * @param name - The zone's name.
 * @returns The dialog's queries, before saving.
 */
async function fillJordanZone(name = 'Jordan') {
  await userEvent.click(await screen.findByRole('button', { name: 'Add zone' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Add zone' }));
  await userEvent.type(dialog.getByLabelText('Zone name'), name);
  await userEvent.click(dialog.getByRole('checkbox', { name: 'Jordan' }));
  await userEvent.type(dialog.getByLabelText('Price'), '3');
  await userEvent.type(dialog.getByLabelText('Delivery from (days)'), '2');
  await userEvent.type(dialog.getByLabelText('Delivery to (days)'), '3');
  return dialog;
}

describe('the zone form', () => {
  it('refuses an empty name, no countries, and a rate without a price', () => {
    const form = convertShippingZoneToForm(null, 'JOD', 'Standard');
    expect(convertShippingZoneFormToInput(form, 'JOD')).toEqual({
      errors: { name: 'required', countries: 'required', 'rates.0.price': 'required' },
    });
  });

  it('turns typed amounts into minor units, and a price condition into bounds', () => {
    const form = convertShippingZoneToForm(null, 'JOD', 'Free');
    const [rate] = form.rates;
    if (!rate) throw new Error('A new zone starts with a rate.');
    const result = convertShippingZoneFormToInput(
      {
        ...form,
        name: ' Jordan ',
        countries: ['JO'],
        codEnabled: true,
        codFee: '2',
        rates: [{ ...rate, price: '0', condition: 'price', minSubtotal: '50' }],
      },
      'JOD',
    );
    expect(result).toMatchObject({
      input: {
        name: 'Jordan',
        codFee: 2000,
        rates: [{ name: 'Free', price: 0, minSubtotal: 50000, maxSubtotal: null }],
      },
    });
  });
});

describe('the shipping screen (42)', () => {
  it('adds a zone with rates and shows their conditions and prices', async () => {
    renderAdmin(SHIPPING);
    expect(await screen.findByText('No shipping zones yet')).toBeInTheDocument();
    const dialog = await fillJordanZone();
    // A second rate, express to Amman only.
    await userEvent.click(dialog.getByRole('button', { name: 'Add rate' }));
    await userEvent.type(dialog.getByLabelText('Rate name'), 'Express');
    await userEvent.type(dialog.getByLabelText('Price'), '7');
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Amman' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Save zone' }));
    expect(await screen.findByText('Zone saved.')).toBeInTheDocument();
    const [zonesTable] = screen.getAllByRole('table');
    if (!zonesTable) throw new Error('The zones table is missing.');
    const table = within(zonesTable);
    expect(table.getByText('Jordan')).toBeInTheDocument();
    expect(table.getByText(matchReading('Jordan · all 12 governorates'))).toBeInTheDocument();
    expect(table.getByText(matchReading('Standard · 2–3 days'))).toBeInTheDocument();
    expect(table.getByText(matchReading('Amman only'))).toBeInTheDocument();
    expect(fakeShipping.saves[0]).toMatchObject({
      countries: ['JO'],
      rates: [
        { name: 'Standard', price: 3000, minDays: 2, maxDays: 3, regions: [] },
        { name: 'Express', price: 7000, regions: ['JO-AM'] },
      ],
    });
  });

  it('refuses a country another zone covers on its field', async () => {
    renderAdmin(SHIPPING);
    let dialog = await fillJordanZone();
    await userEvent.click(dialog.getByRole('button', { name: 'Save zone' }));
    await screen.findByText('Zone saved.');
    dialog = await fillJordanZone('Jordan again');
    await userEvent.click(dialog.getByRole('button', { name: 'Save zone' }));
    expect(
      await dialog.findByText('Another zone already covers this destination.'),
    ).toBeInTheDocument();
  });

  it('switches cash on delivery in a zone, and deletes a zone', async () => {
    renderAdmin(SHIPPING);
    const dialog = await fillJordanZone();
    await userEvent.click(dialog.getByRole('button', { name: 'Save zone' }));
    const cod = await screen.findByRole('switch', { name: /^Cash on delivery · Jordan$/u });
    await userEvent.click(cod);
    expect(await screen.findByText('Cash on delivery saved.')).toBeInTheDocument();
    expect(fakeShipping.zones[0]?.codEnabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: matchReading('Actions for Jordan') }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete zone' }));
    const confirm = within(
      await screen.findByRole('dialog', { name: matchReading('Delete Jordan?') }),
    );
    await userEvent.click(confirm.getByRole('button', { name: 'Delete zone' }));
    expect(await screen.findByText('No shipping zones yet')).toBeInTheDocument();
  });

  it('lets a person who can only view read it without changing anything', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(SHIPPING);
    expect(await screen.findByText('You can view these settings only.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add zone' })).not.toBeInTheDocument();
  });
});
