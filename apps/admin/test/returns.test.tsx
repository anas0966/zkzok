// Fulfilment, returns and refunds in the admin, in jsdom against the fake API
// (docs/tasks/P4-07-fulfillment-returns.md, P4-07c): an order is fulfilled from a location with
// its tracking number (57) and its shipment marked delivered; a return is created from the
// order, approved, received back into a location and closed (59, 60); a refund is figured from
// its lines and recorded (58); a member with a refund limit records it awaiting approval and
// cannot answer it.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { buildFakeOrder, fakeOrders, resetFakeOrders, type FakeOrder } from './fake-orders.ts';
import { fakeShipping, resetFakeShipping } from './fake-shipping.ts';

// Radix Select's pointer and scroll calls; jsdom has no layout.
Element.prototype.hasPointerCapture = () => false;
Element.prototype.scrollIntoView = () => undefined;

const ORDER = '/s/store-done/orders/order-1042';

/**
 * An order of two shirts, confirmed, and how far it went.
 *
 * @param change - What the test changes.
 * @returns The order.
 */
function buildTwoShirtOrder(change: Partial<FakeOrder> = {}): FakeOrder {
  const order = buildFakeOrder(1042, { status: 'confirmed', ...change });
  const [line] = order.lines;
  if (line) Object.assign(line, { quantity: 2, lineTotal: 98_000 });
  return order;
}

/**
 * The order, shipped whole and delivered, and so paid.
 *
 * @returns The order.
 */
function buildDeliveredOrder(): FakeOrder {
  const order = buildTwoShirtOrder({ paymentStatus: 'paid', fulfillmentStatus: 'fulfilled' });
  const [line] = order.lines;
  if (line) line.fulfilledQuantity = 2;
  order.fulfillments = [
    {
      id: 'shipment-1',
      locationId: 'location-amman',
      carrier: 'Aramex',
      trackingNumber: 'AX123',
      status: 'delivered',
      createdAt: '2026-12-23T11:00:00.000Z',
      deliveredAt: '2026-12-23T11:30:00.000Z',
      lines: [{ orderLineId: 'line-1042', quantity: 2 }],
    },
  ];
  return order;
}

beforeEach(() => {
  resetFakeOrders();
  resetFakeShipping();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('fulfilling an order (57)', () => {
  it('ships the units left from a location with a tracking number, then marks it delivered', async () => {
    fakeOrders.orders = [buildTwoShirtOrder()];
    renderAdmin(ORDER);
    await userEvent.click(await screen.findByRole('link', { name: 'Fulfill items' }));
    expect(await screen.findByRole('heading', { name: 'Fulfill items' })).toBeInTheDocument();
    expect(screen.getByText(matchReading('5 on hand here'))).toBeInTheDocument();
    const units = screen.getByRole('spinbutton', {
      name: matchReading('Units of Linen Shirt to ship'),
    });
    expect(units).toHaveValue(2);
    await userEvent.type(screen.getByLabelText('Carrier'), 'Aramex');
    await userEvent.type(screen.getByLabelText('Tracking number'), 'AX123');
    await userEvent.click(screen.getByRole('button', { name: 'Fulfill items' }));
    expect(await screen.findByText('Items fulfilled.', { exact: true })).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toEqual({
      locationId: 'location-amman',
      lines: [{ orderLineId: 'line-1042', quantity: 2 }],
      notifyCustomer: true,
      carrier: 'Aramex',
      trackingNumber: 'AX123',
    });
    // Back on the order, its shipment with "Mark delivered".
    const shipments = await screen.findByRole('heading', { name: 'Shipments' });
    const card = shipments.closest('div.rounded-lg, section, article') ?? document.body;
    expect(within(card as HTMLElement).getByText('Aramex · AX123')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Mark delivered' }));
    expect(
      await screen.findByText('Shipment marked delivered.', { exact: true }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark delivered' })).not.toBeInTheDocument();
  });

  it('buys a label from a connected carrier, without telling the customer', async () => {
    fakeOrders.orders = [buildTwoShirtOrder()];
    fakeShipping.labelQuotes = [
      {
        appId: 'aramex',
        appName: 'Aramex',
        service: 'standard',
        serviceName: 'Standard',
        amount: 3000,
        currency: 'JOD',
        minDays: 2,
        maxDays: 3,
      },
    ];
    renderAdmin(`${ORDER}/fulfill`);
    await userEvent.click(
      await screen.findByRole('radio', {
        name: /^Buy a label with \W*Aramex\W* · \W*Standard/u,
      }),
    );
    await userEvent.clear(screen.getByLabelText('Weight (g)'));
    await userEvent.type(screen.getByLabelText('Weight (g)'), '800');
    expect(screen.queryByLabelText('Tracking number')).not.toBeInTheDocument();
    expect(await screen.findByText(matchReading('Aramex label'))).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Send the customer the shipping notice with tracking' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Buy label & fulfill' }));
    expect(await screen.findByText('Items fulfilled.', { exact: true })).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toMatchObject({
      notifyCustomer: false,
      label: { appId: 'aramex', service: 'standard', packageId: null, weightGrams: 800 },
    });
    expect(fakeShipping.quoteRequests.at(-1)).toMatchObject({ weightGrams: 800 });
    // The order shows the label's tracking status and links.
    expect(await screen.findByText('Label created')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Track shipment' })).toHaveAttribute(
      'href',
      'https://track.example/SIM-1',
    );
  });

  it('prints a packing slip without prices', async () => {
    fakeOrders.orders = [buildTwoShirtOrder()];
    renderAdmin(`${ORDER}/packing-slip`);
    expect(await screen.findByRole('heading', { name: 'Packing slip' })).toBeInTheDocument();
    expect(screen.getByText('Linen Shirt')).toBeInTheDocument();
    expect(screen.queryByText(/JOD/u)).not.toBeInTheDocument();
  });

  it('keeps a location without enough stock from shipping', async () => {
    fakeOrders.orders = [buildTwoShirtOrder()];
    renderAdmin(`${ORDER}/fulfill`);
    await screen.findByText(matchReading('5 on hand here'));
    await userEvent.click(screen.getByRole('combobox', { name: 'Ship from' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Irbid' }));
    expect(await screen.findByText('Not enough here')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fulfill items' })).toBeDisabled();
  });
});

describe('returns and refunds', () => {
  it('creates a return from the order, then approves, receives and closes it', async () => {
    fakeOrders.orders = [buildDeliveredOrder()];
    renderAdmin(ORDER);
    await userEvent.click(await screen.findByRole('button', { name: 'Create return' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByRole('spinbutton', {
        name: matchReading('Units of Linen Shirt coming back'),
      }),
      '1',
    );
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Too big');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create return' }));
    expect(
      await screen.findByText(matchReading('Return R-1001 created.'), { exact: true }),
    ).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toEqual({
      lines: [{ orderLineId: 'line-1042', quantity: 1 }],
      reason: 'Too big',
    });
    // The returns list (59), then the return (60).
    renderAdmin('/s/store-done/orders/returns');
    expect(
      await screen.findByRole('radio', { name: matchReading('Requested · 1') }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Review R-1001' }));
    expect(
      await screen.findByRole('heading', { name: matchReading('Return R-1001') }),
    ).toBeInTheDocument();
    expect(screen.getByText('Too big')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve return' }));
    expect(await screen.findByText('Return approved.', { exact: true })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Receive return' }));
    const receipt = await screen.findByRole('dialog');
    await userEvent.click(
      within(receipt).getByRole('radio', { name: matchReading('Back to Amman Central') }),
    );
    await userEvent.click(within(receipt).getByRole('button', { name: 'Receive return' }));
    expect(await screen.findByText('Return received.', { exact: true })).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toEqual({ locationId: 'location-amman' });
    expect(await screen.findByText(matchReading('Restocked at Amman Central'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close return' }));
    expect(await screen.findByText('Return closed.', { exact: true })).toBeInTheDocument();
  });

  it('refunds a line by bank transfer for the amount figured', async () => {
    fakeOrders.orders = [buildDeliveredOrder()];
    renderAdmin(ORDER);
    await userEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByRole('spinbutton', {
        name: matchReading('Units of Linen Shirt to refund'),
      }),
      '1',
    );
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Wrong size');
    const submit = within(dialog).getByRole('button', { name: /^Refund\W*JOD\s49\.000\W*$/u });
    await userEvent.click(submit);
    expect(
      await screen.findByText(/^Refund of\W*JOD\s49\.000\W*recorded\.$/u, { exact: true }),
    ).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toEqual({
      lines: [{ orderLineId: 'line-1042', quantity: 1 }],
      includeShipping: false,
      method: 'bank_transfer',
      reason: 'Wrong size',
    });
    expect(await screen.findByText('Partially refunded')).toBeInTheDocument();
  });

  it('shows a card order’s attempts, and refunds it to the card through the app (P5-05)', async () => {
    const order = buildDeliveredOrder();
    order.paymentMethod = 'card';
    order.paymentAttempts = [
      {
        attempt: 1,
        appName: 'Stripe',
        status: 'succeeded',
        failureCode: null,
        amount: 98_000,
        currency: 'JOD',
        createdAt: '2026-12-23T10:25:00.000Z',
      },
    ];
    fakeOrders.orders = [order];
    renderAdmin(ORDER);
    expect(await screen.findByText('Card payments')).toBeInTheDocument();
    expect(screen.getByText(matchReading('Attempt 1 · Stripe'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('radio', { name: 'Original payment (card)' })).toBeChecked();
    await userEvent.type(within(dialog).getByLabelText('Refund amount'), '5');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Late delivery');
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^Refund\W*JOD\s5\.000\W*$/u }),
    );
    expect(fakeOrders.inputs.at(-1)).toMatchObject({ amount: 5_000, method: 'original_payment' });
    expect(await screen.findByText('Processing')).toBeInTheDocument();
  });

  it('sends a limited member’s refund for approval, which they cannot answer', async () => {
    fakeOrders.orders = [buildDeliveredOrder()];
    fakeOrders.refundLimited = true;
    renderAdmin(ORDER);
    await userEvent.click(await screen.findByRole('button', { name: 'Refund' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Refund amount'), '5');
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Late delivery');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Cash' }));
    await userEvent.click(
      within(dialog).getByRole('button', { name: /^Refund\W*JOD\s5\.000\W*$/u }),
    );
    expect(
      await screen.findByText(/^Refund of\W*JOD\s5\.000\W*sent for approval\.$/u, {
        exact: true,
      }),
    ).toBeInTheDocument();
    expect(fakeOrders.inputs.at(-1)).toMatchObject({ amount: 5_000, method: 'cash' });
    expect(await screen.findByText('Awaiting approval')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(
      await screen.findByText(
        'Only the owner or a member without a refund limit can answer a refund.',
        { exact: true },
      ),
    ).toBeInTheDocument();
  });
});
