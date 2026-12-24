// The notifications screen (47) in jsdom against the fake API
// (docs/tasks/P4-09-order-notifications.md, P4-09b): a channel switches at once; a message's
// texts are edited by language with a live preview and saved; an unknown variable stops the
// preview; the codes are always on; the sending address follows the verified domain; the
// member stops their own alert, and one their role does not reach cannot be turned on; a
// person who can only view changes no message.
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { fakeCatalog } from './fake-catalog.ts';
import { createFakeSender, fakeDomains, resetFakeDomains } from './fake-domains.ts';
import { fakeNotifications, resetFakeNotifications } from './fake-notifications.ts';

const PAGE = '/s/store-done/settings/notifications';

beforeEach(() => {
  resetFakeNotifications();
  resetFakeDomains();
  fakeCatalog.level = 'edit';
  stubApi({ signedIn: true });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the notifications screen (47)', () => {
  it('lists the messages with their channels, the codes always on, and switches one at once', async () => {
    renderAdmin(PAGE);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Notifications' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        matchReading('Sent by zkzok in Odeh Home’s name until your email domain is verified'),
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: matchReading('WhatsApp for Order cancelled') }),
    ).not.toBeChecked();
    expect(screen.getAllByText('Always on')).toHaveLength(2);
    await userEvent.click(
      screen.getByRole('switch', { name: matchReading('WhatsApp for Order cancelled') }),
    );
    expect(await screen.findByText('Message saved', { exact: true })).toBeInTheDocument();
    expect(fakeNotifications.saves).toEqual([
      { message: 'orderCancelled', emailEnabled: true, whatsappEnabled: true },
    ]);
    expect(
      screen.getByRole('switch', { name: matchReading('WhatsApp for Order cancelled') }),
    ).toBeChecked();
  });

  it('edits a message’s texts with a live preview, and refuses an unknown variable', async () => {
    renderAdmin(PAGE);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Order confirmation' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('radio', { name: 'English' }));
    const heading = within(dialog).getByLabelText('Heading');
    await userEvent.type(heading, 'Hello {{customer_name}');
    const frame = await within(dialog).findByTitle('Preview');
    await vi.waitFor(() => {
      expect(frame.getAttribute('srcdoc')).toContain('Hello Ahmad');
    });
    await userEvent.type(within(dialog).getByLabelText('Subject'), 'Hi {{wrong}');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/unknown variable/u);
    await userEvent.clear(within(dialog).getByLabelText('Subject'));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Message saved', { exact: true })).toBeInTheDocument();
    expect(fakeNotifications.saves.at(-1)).toMatchObject({
      message: 'orderConfirmation',
      en: { subject: '', heading: 'Hello {customer_name}', body: '' },
    });
  });

  it('names the store’s verified address', async () => {
    fakeDomains.sender = { ...createFakeSender('urbanthreads.com'), status: 'verified' };
    renderAdmin(PAGE);
    expect(
      await screen.findByText(matchReading('Sent from hello@urbanthreads.com')),
    ).toBeInTheDocument();
  });

  it('lets the member stop their own alert, never one their role does not reach', async () => {
    renderAdmin(PAGE);
    const newOrder = await screen.findByRole('switch', { name: 'New order · Email' });
    expect(screen.getByRole('switch', { name: 'Low stock · Email' })).toBeDisabled();
    expect(screen.getByText('Your role doesn’t reach this')).toBeInTheDocument();
    await userEvent.click(newOrder);
    expect(await screen.findByText('Your alerts are saved')).toBeInTheDocument();
    expect(fakeNotifications.alerts[0]).toMatchObject({ alert: 'newOrder', enabled: false });
  });

  it('shows a person who can only view the messages without changing them', async () => {
    fakeCatalog.level = 'view';
    renderAdmin(PAGE);
    expect(
      await screen.findByRole('switch', { name: matchReading('Email for Order confirmation') }),
    ).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Edit / })).not.toBeInTheDocument();
  });
});
