// The billing screens in jsdom against the fake API (docs/tasks/P5-12-billing.md, part 2):
// screen 39 in a trial, after the gateway's page, with a payment that failed and with a
// scheduled end; screen 92 with its preview, what a smaller plan asks, its refusals and
// cancelling; a person who can only view; and a store closed for its subscription (78).
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DONE_STORE, matchReading, readText, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeBilling, resetFakeBilling } from './fake-billing.ts';
import { fakeCatalog } from './fake-catalog.ts';

const BILLING = '/s/store-done/settings/billing';
const CHANGE = '/s/store-done/settings/billing/change';

beforeEach(() => {
  resetFakeBilling();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('plan & billing (39)', () => {
  it('shows a trial with its usage, and sends the owner to the gateway’s page for a card', async () => {
    // jsdom cannot leave the page: the gateway's address is caught instead.
    const assign = vi.fn();
    const { href, origin, pathname, search, hash } = window.location;
    vi.stubGlobal('location', { href, origin, pathname, search, hash, assign });
    renderAdmin(BILLING);
    expect(await screen.findByRole('heading', { level: 2, name: 'Pro' })).toBeInTheDocument();
    expect(screen.getByText('Trial')).toBeInTheDocument();
    expect(screen.getByText(matchReading('6 of 15'))).toBeInTheDocument();
    expect(screen.getByText(matchReading('3 of 5'))).toBeInTheDocument();
    expect(screen.getByText(/No card saved/u)).toBeInTheDocument();
    expect(screen.getByText('No invoices yet.')).toBeInTheDocument();
    const settings = screen.getByRole('navigation', { name: 'Store settings' });
    expect(within(settings).getByRole('link', { name: 'Plan & billing' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add a card' }));
    await vi.waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://gateway.test/setup');
    });
  });

  it('saves the card the gateway’s page returned with', async () => {
    renderAdmin(`${BILLING}?setup=seti_good`);
    expect(await screen.findByText(matchReading('Card ending 4242 saved.'))).toBeInTheDocument();
    expect(await screen.findByText(matchReading('•••• 4242'))).toBeInTheDocument();
    expect(screen.getByText(matchReading('Expires 08/28'))).toBeInTheDocument();
  });

  it('refuses a setup that is not the account’s', async () => {
    renderAdmin(`${BILLING}?setup=forged`);
    expect(await screen.findByText('This card could not be saved.')).toBeInTheDocument();
  });

  it('tells why a payment failed, pays it, and offers the bank’s confirmation', async () => {
    fakeBilling.subscription = {
      ...fakeBilling.subscription,
      status: 'pastDue',
      periodEnd: '2027-02-12T10:00:00.000Z',
    };
    fakeBilling.card = { id: 'card-1', brand: 'visa', last4: '0002', expMonth: 1, expYear: 2030 };
    fakeBilling.openInvoice = { id: 'inv-1', number: 'INV-2027-001', totalCents: 7900 };
    fakeBilling.lastDecline = {
      declineCode: 'insufficient_funds',
      actionUrl: 'https://bank.test/3ds',
    };
    fakeBilling.invoices = [
      {
        id: 'inv-1',
        number: 'INV-2027-001',
        status: 'open',
        totalCents: 7900,
        currency: 'USD',
        createdAt: '2027-01-12T10:00:00.000Z',
      },
      {
        id: 'inv-0',
        number: 'INV-2026-090',
        status: 'paid',
        totalCents: 7900,
        currency: 'USD',
        createdAt: '2026-12-12T10:00:00.000Z',
      },
    ];
    fakeBilling.retry = { status: 'failed', declineCode: 'expired_card', actionUrl: null };
    renderAdmin(BILLING);
    const due = (await screen.findByText('Payment failed')).closest<HTMLElement>('[role="alert"]');
    if (!due) throw new Error('no alert');
    expect(due).toHaveTextContent('not enough funds');
    expect(within(due).getByRole('link', { name: 'Confirm with your bank' })).toHaveAttribute(
      'href',
      'https://bank.test/3ds',
    );
    expect(screen.getByText('Payment due')).toBeInTheDocument();
    const invoices = screen.getByRole('region', { name: 'Invoices' });
    expect(within(invoices).getByRole('row', { name: /INV-2027-001/u })).toHaveTextContent('Due');
    expect(within(invoices).getByRole('row', { name: /INV-2026-090/u })).toHaveTextContent('Paid');

    await userEvent.click(within(due).getByRole('button', { name: 'Pay now' }));
    expect(
      await screen.findByText(matchReading('The payment was not made: the card has expired.')),
    ).toBeInTheDocument();
    fakeBilling.retry = { status: 'requiresAction', declineCode: null, actionUrl: null };
    await userEvent.click(within(due).getByRole('button', { name: 'Pay now' }));
    expect(
      await screen.findByText('Your bank asks you to confirm the payment.'),
    ).toBeInTheDocument();
    fakeBilling.retry = { status: 'succeeded', declineCode: null, actionUrl: null };
    await userEvent.click(within(due).getByRole('button', { name: 'Pay now' }));
    expect(await screen.findByText('Payment received.')).toBeInTheDocument();
  });

  it('shows a scheduled pause with its credit, and keeps the subscription', async () => {
    fakeBilling.subscription = {
      ...fakeBilling.subscription,
      status: 'active',
      period: 'yearly',
      priceCents: 75840,
      creditCents: 1000,
      periodEnd: '2027-12-12T10:00:00.000Z',
      pauseAtPeriodEnd: true,
    };
    renderAdmin(BILLING);
    const scheduled = await screen.findByText(/The store pauses on/u);
    expect(screen.getByText('Credit')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Switch to yearly/u })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep my subscription' }));
    await vi.waitFor(() => {
      expect(fakeBilling.scheduled).toEqual(['resume']);
    });
    await vi.waitFor(() => {
      expect(scheduled).not.toBeInTheDocument();
    });
  });

  it('shows the billing without its actions to a person who can only view', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(BILLING);
    expect(await screen.findByText(/Only those who can change the settings/u)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Change plan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a card' })).not.toBeInTheDocument();
  });
});

describe('change plan (92)', () => {
  it('previews a smaller plan, asks what to remove first, and moves when it fits', async () => {
    fakeBilling.excess = [
      { limit: 'staffSeats', excess: 5 },
      { limit: 'locations', excess: 1 },
    ];
    renderAdmin(CHANGE);
    const basic = await screen.findByRole('radio', { name: /Basic/u });
    expect(screen.getByRole('radio', { name: /Pro/u })).toHaveTextContent('Selected');
    await userEvent.click(basic);
    expect(
      await screen.findByText(matchReading('Remove 5 people from the store’s team first')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(matchReading('Unlink 1 location from the store first')),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: matchReading('Switch to Basic') })).toBeDisabled();
    expect(screen.getByText('Due today')).toBeInTheDocument();

    fakeBilling.excess = [];
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(
      await screen.findByText(matchReading('Your team and locations fit Basic.')),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: matchReading('Switch to Basic') }));
    expect(await screen.findByText(matchReading('Moved to Basic.'))).toBeInTheDocument();
    expect(fakeBilling.changed).toEqual(['basic:yearly']);
  });

  it('tells a refusal by the plan’s limits, the bank, or a missing card', async () => {
    renderAdmin(`${CHANGE}?plan=advanced`);
    const submit = await screen.findByRole('button', { name: matchReading('Switch to Advanced') });
    await vi.waitFor(() => {
      expect(submit).toBeEnabled();
    });
    for (const [code, message] of [
      ['PAYMENT_FAILED', 'The payment was declined. Check your card.'],
      ['NO_PAYMENT_METHOD', 'Add a card first.'],
      ['PLAN_LIMIT', matchReading('Remove what Advanced does not allow first.')],
    ] as const) {
      fakeBilling.refuseChange = code;
      await userEvent.click(submit);
      expect(await screen.findByText(message)).toBeInTheDocument();
    }
  });

  it('pauses at the period’s end instead of changing', async () => {
    renderAdmin(CHANGE);
    await userEvent.click(await screen.findByRole('checkbox', { name: /Pause for \$9\/mo/u }));
    await userEvent.click(screen.getByRole('button', { name: 'Pause at period end' }));
    await vi.waitFor(() => {
      expect(fakeBilling.scheduled).toEqual(['pause']);
    });
  });
});

describe('a store closed for its subscription (78)', () => {
  it('says so on every page, and on its home', async () => {
    cleanup();
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE, lockReason: 'trialEnded' }] });
    renderAdmin('/s/store-done');
    expect(await screen.findByText('Your free trial has ended')).toBeInTheDocument();
    expect(
      screen.getByText((content: string) => readText(content).startsWith('Odeh Home is closed')),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Choose a plan' })[0]).toHaveAttribute(
      'href',
      '/s/store-done/settings/billing/change',
    );
  });

  it('asks a store closed for an unpaid invoice to pay', async () => {
    cleanup();
    stubApi({ signedIn: true, stores: [{ ...DONE_STORE, lockReason: 'unpaid' }] });
    renderAdmin('/s/store-done');
    expect(await screen.findByText('Payment failed')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Pay now' })[0]).toHaveAttribute(
      'href',
      '/s/store-done/settings/billing',
    );
  });
});
