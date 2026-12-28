// The payouts page in jsdom against the fake API (docs/tasks/P5-07-payouts-disputes.md, screen
// 70): the connected app's balance and next payout, the couriers' card waiting for the courier
// apps, the bank transfers to confirm (one marked received), the nearest dispute with its
// provider's link, an app that cannot be read, one that shares no payouts, and the card on 40.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { addFakeInstallation, fakeApps, resetFakeApps } from './fake-apps.ts';
import { fakeCatalog } from './fake-catalog.ts';
import { buildFakeOrder, fakeOrders, resetFakeOrders } from './fake-orders.ts';

const PAGE = '/s/store-done/payouts';

/** Stripe as the page reads it: a balance, two payouts and a dispute to answer. */
const STRIPE_READS = {
  appId: 'stripe',
  appName: 'Stripe',
  mode: 'test',
  dashboardUrl: 'https://dashboard.stripe.com/test',
  unavailable: false,
  available: [{ amount: 321_040, currency: 'JOD' }],
  pending: [],
  payouts: [
    {
      id: 'po_1',
      amount: 214_000,
      currency: 'JOD',
      status: 'inTransit',
      arrivalDate: '2026-12-04T00:00:00.000Z',
      destination: 'Arab Bank •••• 4410',
      failureCode: null,
    },
    {
      id: 'po_2',
      amount: 172_200,
      currency: 'JOD',
      status: 'failed',
      arrivalDate: '2026-11-26T00:00:00.000Z',
      destination: null,
      failureCode: 'account_closed',
    },
  ],
  disputes: [
    {
      id: 'dp_1',
      amount: 89_000,
      currency: 'JOD',
      reason: 'product_not_received',
      status: 'needsResponse',
      respondBy: '2026-12-09T00:00:00.000Z',
      openedAt: '2026-11-29T00:00:00.000Z',
      orderId: null,
      dashboardUrl: 'https://dashboard.stripe.com/test/disputes/dp_1',
    },
  ],
};

beforeEach(() => {
  resetFakeApps();
  resetFakeOrders();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('payments & payouts (70)', () => {
  it('shows the balance, the next payout, the couriers’ card and the nearest dispute', async () => {
    fakeApps.payouts = [STRIPE_READS];
    renderAdmin(PAGE);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Payments & payouts' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(matchReading('Stripe · available'))).toBeInTheDocument();
    expect(screen.getByText('Test mode')).toBeInTheDocument();
    expect(screen.getByText(/321\.040/u)).toBeInTheDocument();
    expect(screen.getByText(matchReading('Stripe pays out Dec 4, 2026'))).toBeInTheDocument();
    expect(screen.getByText('Arrives with the courier apps')).toBeInTheDocument();
    expect(screen.getByText(matchReading('1 open'))).toBeInTheDocument();
    const alert = screen.getByRole('alert');
    expect(within(alert).getByText(matchReading('Dispute of JOD 89.000 at Stripe'))).toBeTruthy();
    expect(within(alert).getByRole('link', { name: 'Respond' })).toHaveAttribute(
      'href',
      'https://dashboard.stripe.com/test/disputes/dp_1',
    );
    // The payouts tab: each payout with its state and bank.
    expect(screen.getByText('In transit')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
    expect(screen.getByText('Arab Bank •••• 4410')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Disputes' }));
    expect(await screen.findByText('product not received')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: matchReading('Open in Stripe') })).toHaveAttribute(
      'href',
      'https://dashboard.stripe.com/test/disputes/dp_1',
    );
  });

  it('shows the cash the couriers hold, and each delivery remitted or not (P5-08)', async () => {
    fakeApps.codRemittances = {
      waiting: [{ currency: 'JOD', count: 1, amount: 52_000 }],
      shipments: [
        {
          fulfillmentId: 'shipment-1',
          orderId: 'order-1042',
          orderNumber: 1042,
          carrier: 'Aramex',
          trackingNumber: 'SIM-1',
          amount: 52_000,
          currency: 'JOD',
          deliveredAt: '2026-12-01T10:00:00.000Z',
          remittedAt: null,
          remittanceBatch: null,
        },
        {
          fulfillmentId: 'shipment-2',
          orderId: 'order-1041',
          orderNumber: 1041,
          carrier: 'Aramex',
          trackingNumber: 'SIM-2',
          amount: 18_500,
          currency: 'JOD',
          deliveredAt: '2026-11-28T10:00:00.000Z',
          remittedAt: '2026-12-02T10:00:00.000Z',
          remittanceBatch: 'RB-77',
        },
      ],
    };
    renderAdmin(PAGE);
    expect(
      await screen.findByText(matchReading('1 delivery waiting for the courier’s payment')),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'COD remittances' }));
    expect(await screen.findByText('With the courier')).toBeInTheDocument();
    expect(screen.getByText(matchReading('Remitted Dec 2, 2026'))).toBeInTheDocument();
    expect(screen.getByText('RB-77')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: matchReading('#1042') })).toHaveAttribute(
      'href',
      '/s/store-done/orders/order-1042',
    );
  });

  it('lists the bank transfers to confirm and marks one received', async () => {
    fakeApps.unpaidTransfers = [{ currency: 'JOD', count: 1, amount: 64_000 }];
    fakeOrders.orders = [
      buildFakeOrder(1031, {
        paymentMethod: 'bank_transfer',
        status: 'awaiting_payment',
        paymentStatus: 'pending',
      }),
    ];
    renderAdmin(PAGE);
    expect(await screen.findByText(matchReading('1 order waiting for your check'))).toBeTruthy();
    await userEvent.click(screen.getByRole('tab', { name: 'Bank transfers' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark as received' }));
    expect(await screen.findByText(matchReading('Order #1031 is paid.'))).toBeInTheDocument();
    expect(fakeOrders.queries.at(0)).toMatchObject({
      tab: 'unpaid',
      paymentMethod: 'bank_transfer',
    });
  });

  it('says when an app can’t be read, and links the dashboard of one that shares no payouts', async () => {
    fakeApps.payouts = [
      {
        ...STRIPE_READS,
        appId: 'tap',
        appName: 'Tap',
        mode: 'live',
        dashboardUrl: 'https://businesses.tap.company',
        available: null,
        pending: null,
        payouts: null,
        disputes: null,
      },
      { ...STRIPE_READS, unavailable: true, available: null, payouts: [], disputes: [] },
    ];
    renderAdmin(PAGE);
    expect(
      await screen.findByText(
        matchReading(
          'Stripe couldn’t be read right now. Its figures show again on your next visit.',
        ),
      ),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: matchReading('See it in Tap') }),
    ).toHaveAttribute('href', 'https://businesses.tap.company');
    expect(screen.getByRole('link', { name: matchReading('Open Tap') })).toBeInTheDocument();
    expect(screen.getByText(matchReading('None open'))).toBeInTheDocument();
  });

  it('shows no app connected, and is reached from the payouts card on 40', async () => {
    addFakeInstallation('stripe');
    renderAdmin('/s/store-done/settings/payments');
    const open = await screen.findByRole('link', { name: 'View payouts' });
    expect(open).toHaveAttribute('href', PAGE);
    await userEvent.click(open);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('Connect a payment app')).toBeInTheDocument();
  });
});
