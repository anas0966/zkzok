// The orders screens (14, 17) in jsdom against the fake API (docs/tasks/P4-06-admin-orders.md,
// P4-06b): a store without orders shows its empty state; the list shows each order with its
// badges, tab counts, search and payment filter; an order shows its lines, amounts, customer
// and timeline; a transfer is marked received, a cash-on-delivery order confirmed by hand or
// cancelled with a reason, a note posted; an order changed meanwhile shows as it is; a person
// who can only view changes nothing.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { buildFakeOrder, fakeOrders, resetFakeOrders } from './fake-orders.ts';

// Radix Select's pointer and scroll calls; jsdom has no layout.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

const ORDERS = '/s/store-done/orders';

beforeEach(() => {
  resetFakeOrders();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the orders list (14)', () => {
  it('shows the empty state for a store without orders (142)', async () => {
    renderAdmin(ORDERS);
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeInTheDocument();
  });

  it('lists orders with their badges, counts each tab, searches and filters', async () => {
    fakeOrders.orders = [
      buildFakeOrder(1042),
      buildFakeOrder(1041, {
        paymentMethod: 'bank_transfer',
        status: 'awaiting_payment',
        shippingAddress: {
          ...buildFakeOrder(1).shippingAddress,
          firstName: 'Rana',
          lastName: 'Odeh',
        },
      }),
      buildFakeOrder(1040, { status: 'cancelled' }),
    ];
    renderAdmin(ORDERS);
    const link = await screen.findByRole('link', { name: matchReading('#1042') });
    expect(link).toHaveAttribute('href', '/s/store-done/orders/order-1042');
    expect(screen.getByText(matchReading('3 orders'))).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: matchReading('To confirm · 1') })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: matchReading('Unpaid · 2') })).toBeInTheDocument();
    expect(screen.getByText('Awaiting transfer')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: matchReading('Cancelled · 1') }));
    expect(await screen.findByRole('link', { name: matchReading('#1040') })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: matchReading('#1042') })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: matchReading('All · 3') }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search orders' }), 'rana');
    expect(await screen.findByText('Rana Odeh')).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.queryByRole('link', { name: matchReading('#1042') })).not.toBeInTheDocument();
    });
    expect(fakeOrders.queries.at(-1)).toMatchObject({ search: 'rana', tab: 'all', page: 1 });
  });
});

describe('an order (17)', () => {
  it('shows its lines, amounts, customer and timeline', async () => {
    fakeOrders.orders = [buildFakeOrder(1042)];
    renderAdmin(`${ORDERS}/order-1042`);
    expect(await screen.findByRole('heading', { name: matchReading('#1042') })).toBeInTheDocument();
    expect(screen.getByText('Linen Shirt')).toBeInTheDocument();
    expect(screen.getByText('Cash-on-delivery fee')).toBeInTheDocument();
    expect(screen.getByText('Ring twice')).toBeInTheDocument();
    expect(screen.getByText('Agreed to news and offers')).toBeInTheDocument();
    expect(screen.getByText(matchReading('The customer placed this order'))).toBeInTheDocument();
  });

  it('confirms a cash-on-delivery order by hand, then cancels it with a reason', async () => {
    fakeOrders.orders = [buildFakeOrder(1042)];
    renderAdmin(`${ORDERS}/order-1042`);
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm order' }));
    const prompt = within(
      await screen.findByRole('dialog', {
        name: matchReading('Confirm order #1042 without its code?'),
      }),
    );
    await userEvent.click(prompt.getByRole('button', { name: 'Confirm order' }));
    expect(await screen.findByText('Order confirmed.')).toBeInTheDocument();
    expect(screen.getByText(matchReading('Ahmad Odeh confirmed the order'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm order' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel order' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: matchReading('Cancel order #1042?') }),
    );
    await userEvent.type(dialog.getByLabelText('Reason (for the team)'), 'Customer asked');
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel order' }));
    expect(
      await screen.findByText('Order cancelled. Its stock is back on sale.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Customer asked')).toBeInTheDocument();
    expect(fakeOrders.orders[0]?.status).toBe('cancelled');
  });

  it('marks a transfer received, posts a note, and shows an order changed meanwhile', async () => {
    fakeOrders.orders = [
      buildFakeOrder(1041, { paymentMethod: 'bank_transfer', status: 'awaiting_payment' }),
    ];
    renderAdmin(`${ORDERS}/order-1041`);
    await userEvent.type(await screen.findByLabelText('Team note'), 'Called the bank');
    await userEvent.click(screen.getByRole('button', { name: 'Post' }));
    expect(await screen.findByText('Called the bank')).toBeInTheDocument();
    // Paid in the meantime (another member): the button meets an order no longer waiting.
    const order = fakeOrders.orders[0];
    if (order) order.status = 'confirmed';
    await userEvent.click(screen.getByRole('button', { name: 'Mark transfer received' }));
    expect(
      await screen.findByText('The order changed in the meantime. It now shows as it is.'),
    ).toBeInTheDocument();
    await vi.waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Mark transfer received' }),
      ).not.toBeInTheDocument();
    });
  });

  it('lets a viewer read without actions, and says when the order does not exist', async () => {
    fakeCatalog.level = 'view';
    fakeOrders.orders = [buildFakeOrder(1042)];
    renderAdmin(`${ORDERS}/order-1042`);
    expect(
      await screen.findByText('You can view this order but not change it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Team note')).not.toBeInTheDocument();
    cleanup();
    renderAdmin(`${ORDERS}/order-404`);
    expect(
      await screen.findByRole('heading', { name: /not found|doesn’t exist|does not exist/iu }),
    ).toBeInTheDocument();
  });
});
