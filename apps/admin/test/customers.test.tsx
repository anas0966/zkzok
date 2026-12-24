// The customers screens (20, 21, 144) in jsdom against the fake API
// (docs/tasks/P4-08-customers.md, P4-08b): a store without customers shows its empty state and
// adds one; the list shows each customer with their orders and spending, searches and sorts; a
// phone another customer has is refused on its field; a customer shows their totals, orders,
// contact and addresses, takes a note, changes their details, adds and deletes an address; a
// person who can only view changes nothing; an order links to its customer.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { buildFakeCustomer, fakeCustomers, resetFakeCustomers } from './fake-customers.ts';
import { buildFakeOrder, fakeOrders, resetFakeOrders } from './fake-orders.ts';

// Radix Select's pointer and scroll calls; jsdom has no layout.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

const CUSTOMERS = '/s/store-done/customers';

beforeEach(() => {
  resetFakeCustomers();
  resetFakeOrders();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the customers list (20, 144)', () => {
  it('shows the empty state, and adds a first customer', async () => {
    renderAdmin(CUSTOMERS);
    expect(await screen.findByRole('heading', { name: 'No customers yet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('First name'), 'Rana');
    await userEvent.type(within(dialog).getByLabelText('Phone'), '+962790000009');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Customer added.', { exact: true })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Rana' })).toBeInTheDocument();
  });

  it('lists customers with their orders and spending, searches, and refuses a taken phone', async () => {
    fakeCustomers.customers = [
      buildFakeCustomer(1),
      buildFakeCustomer(2, { firstName: 'Dana', lastName: 'Khoury', totalSpent: 150_000 }),
    ];
    renderAdmin(CUSTOMERS);
    const link = await screen.findByRole('link', { name: 'Dana Khoury' });
    expect(link).toHaveAttribute('href', '/s/store-done/customers/customer-2');
    expect(screen.getByText(matchReading('2 customers'))).toBeInTheDocument();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search customers' }), 'dana');
    await vi.waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Ahmad Saleh' })).not.toBeInTheDocument();
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('First name'), 'Copy');
    await userEvent.type(within(dialog).getByLabelText('Phone'), '+962790000001');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await within(dialog).findByText(
        'Enter a phone with its country code that no other customer has.',
      ),
    ).toBeInTheDocument();
  });
});

describe('a customer (21)', () => {
  it('shows their totals and orders, takes a note, edits them and their addresses', async () => {
    fakeCustomers.customers = [buildFakeCustomer(1)];
    fakeOrders.orders = [buildFakeOrder(1042, { customerId: 'customer-1', status: 'confirmed' })];
    renderAdmin(`${CUSTOMERS}/customer-1`);
    expect(await screen.findByRole('heading', { name: 'Ahmad Saleh' })).toBeInTheDocument();
    expect(screen.getByText('Total spent')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: matchReading('#1042') })).toHaveAttribute(
      'href',
      '/s/store-done/orders/order-1042',
    );
    await userEvent.type(screen.getByLabelText('Team note'), 'Prefers calls');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Note added.', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('Prefers calls')).toBeInTheDocument();
    // Their details.
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const details = await screen.findByRole('dialog');
    const last = within(details).getByLabelText('Last name');
    await userEvent.clear(last);
    await userEvent.type(last, 'Odeh');
    await userEvent.click(within(details).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Ahmad Odeh' })).toBeInTheDocument();
    // An address in Irbid as the default, then the old one deleted.
    await userEvent.click(screen.getByRole('button', { name: 'Add address' }));
    const address = await screen.findByRole('dialog');
    await userEvent.click(within(address).getByRole('combobox', { name: 'Governorate' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Irbid' }));
    await userEvent.type(within(address).getByLabelText('City'), 'Irbid');
    await userEvent.type(within(address).getByLabelText('Street and building'), 'University St 4');
    await userEvent.click(
      within(address).getByRole('checkbox', { name: 'Make it the default address' }),
    );
    await userEvent.click(within(address).getByRole('button', { name: 'Save address' }));
    expect(await screen.findByText('Address saved.', { exact: true })).toBeInTheDocument();
    expect(fakeCustomers.inputs.at(-1)).toMatchObject({
      isDefault: true,
      address: { region: 'JO-IR', city: 'Irbid', country: 'JO' },
    });
    const [, oldHome] = screen.getAllByRole('button', { name: 'Delete address' });
    if (!oldHome) throw new Error('The old address is not shown.');
    await userEvent.click(oldHome);
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete address' }),
    );
    expect(await screen.findByText('Address deleted.', { exact: true })).toBeInTheDocument();
    expect(fakeCustomers.customers[0]?.addresses.map((each) => each.address['city'])).toEqual([
      'Irbid',
    ]);
  });

  it('locks the masked phone and email for a role that hides them, and saves without them', async () => {
    fakeCustomers.customers = [
      buildFakeCustomer(1, {
        phone: '+962•••••0001',
        email: 'a•••@example.com',
        contactHidden: true,
      }),
    ];
    renderAdmin(`${CUSTOMERS}/customer-1`);
    expect(await screen.findByText('a•••@example.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const details = await screen.findByRole('dialog');
    expect(within(details).getByLabelText('Phone')).toBeDisabled();
    expect(within(details).getByLabelText('Email')).toBeDisabled();
    expect(
      within(details).getAllByText('Hidden for your role: it can’t be changed here.'),
    ).toHaveLength(2);
    const last = within(details).getByLabelText('Last name');
    await userEvent.clear(last);
    await userEvent.type(last, 'Odeh');
    await userEvent.click(within(details).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Ahmad Odeh' })).toBeInTheDocument();
    const sent = fakeCustomers.inputs.at(-1) ?? {};
    expect(sent).not.toHaveProperty('phone');
    expect(sent).not.toHaveProperty('email');
    // A new address does not copy the masked phone.
    await userEvent.click(screen.getByRole('button', { name: 'Add address' }));
    const address = await screen.findByRole('dialog');
    expect(within(address).getByLabelText('Phone (optional)')).toHaveValue('');
  });

  it('shows a viewer the customer without changes, and links an order to its customer', async () => {
    fakeCatalog.level = 'view';
    fakeCustomers.customers = [buildFakeCustomer(1)];
    fakeOrders.orders = [buildFakeOrder(1042, { customerId: 'customer-1' })];
    renderAdmin(`${CUSTOMERS}/customer-1`);
    expect(
      await screen.findByText('You can view this customer but not change them.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Team note')).not.toBeInTheDocument();
    cleanup();
    renderAdmin('/s/store-done/orders/order-1042');
    expect(await screen.findByRole('link', { name: 'Ahmad Saleh' })).toHaveAttribute(
      'href',
      '/s/store-done/customers/customer-1',
    );
  });
});
