// The abandoned checkouts screen (63) in jsdom against the fake API
// (docs/tasks/P4-10-abandoned-checkouts.md, P4-10b): the figures with their change, each
// checkout's contact, cart and recovery; "Send" once for one not reminded; "View" for the
// details and the order; the recovery settings saved; a person who can only view sends
// nothing and changes no setting; the orders list links here.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeAbandoned, resetFakeAbandoned } from './fake-abandoned.ts';
import { fakeCatalog } from './fake-catalog.ts';

// jsdom has no scrolling; the select scrolls its chosen option into view.
Element.prototype.scrollIntoView = () => undefined;

const PAGE = '/s/store-done/orders/abandoned';

beforeEach(() => {
  resetFakeAbandoned();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the abandoned checkouts screen (63)', () => {
  it('shows the figures and each checkout’s recovery, and sends a reminder once', async () => {
    renderAdmin(PAGE);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Abandoned checkouts' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('212')).toBeInTheDocument();
    expect(screen.getByText(matchReading('18% recovery rate'))).toBeInTheDocument();
    expect(screen.getByLabelText(matchReading('+12% from the 30 days before'))).toBeInTheDocument();
    expect(screen.getByText('WhatsApp', { selector: '.text-heading-h4' })).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    const [first, second, third] = rows as [HTMLElement, HTMLElement, HTMLElement];
    expect(rows).toHaveLength(3);
    expect(within(first).getByText('#C-1001')).toBeInTheDocument();
    expect(within(first).getByText('Not sent')).toBeInTheDocument();
    expect(within(second).getByText('Reminder sent')).toBeInTheDocument();
    expect(within(third).getByText(matchReading('Recovered · #1041'))).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: matchReading('Send a reminder to #C-1001') }),
    );
    expect(await screen.findByText('Reminder on its way', { exact: true })).toBeInTheDocument();
    expect(fakeAbandoned.sent).toEqual(['checkout-1']);
    expect(
      await screen.findByRole('button', { name: matchReading('View #C-1001') }),
    ).toBeInTheDocument();
  });

  it('shows a checkout’s details with its order', async () => {
    renderAdmin(PAGE);
    await userEvent.click(
      await screen.findByRole('button', { name: matchReading('View #C-1003') }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('hani@example.com')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('link', { name: matchReading('Open order #1041') }),
    ).toHaveAttribute('href', '/s/store-done/orders/order-1');
  });

  it('saves the recovery settings', async () => {
    renderAdmin(PAGE);
    await userEvent.click(await screen.findByRole('button', { name: 'Recovery settings' }));
    const dialog = await screen.findByRole('dialog');
    const enabled = await within(dialog).findByRole('switch', {
      name: 'Send a reminder for abandoned checkouts',
    });
    expect(enabled).toBeChecked();
    await userEvent.click(enabled);
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Send it after' }));
    await userEvent.click(await screen.findByRole('option', { name: '6 hours' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Recovery settings saved', { exact: true })).toBeInTheDocument();
    expect(fakeAbandoned.settings).toEqual({ enabled: false, delayHours: 6 });
  });

  it('lets a person who can only view look, without sending or settings', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(PAGE);
    expect(await screen.findByText('#C-1001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send/u })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Recovery settings' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^View/u })).toHaveLength(3);
  });

  it('is linked from the orders list', async () => {
    renderAdmin('/s/store-done/orders');
    expect(await screen.findByRole('link', { name: 'Abandoned checkouts' })).toHaveAttribute(
      'href',
      '/s/store-done/orders/abandoned',
    );
  });
});
