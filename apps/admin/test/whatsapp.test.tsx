// The WhatsApp Business app in jsdom against the fake API (docs/tasks/P5-10-whatsapp.md, part
// 2): connecting through the connect window, which answers on a same-origin channel with the
// page's state (another state is ignored; an expired code and a cancel each say so); the
// templates with Meta's review and sending the rejected ones again; the latest messages with
// their delivery; no Meta app; a person who can only view; and 47's sender line and badges.
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readWhatsappMessageStatus } from '../src/whatsapp-api.ts';
import { readWhatsappSignupAnswer } from '../src/whatsapp-app-connect.tsx';
import { matchReading, renderAdmin, stubApi } from './admin-harness.tsx';
import { addFakeInstallation, fakeApps, resetFakeApps } from './fake-apps.ts';
import { fakeCatalog } from './fake-catalog.ts';
import { resetFakeDomains } from './fake-domains.ts';
import { resetFakeNotifications } from './fake-notifications.ts';
import {
  addFakeWhatsappNumber,
  fakeWhatsapp,
  resetFakeWhatsapp,
  setFakeWhatsappTemplates,
} from './fake-whatsapp.ts';

const PAGE = '/s/store-done/apps/whatsapp';

/** The connect window's channel, as the API's page answers on it. */
const CHANNEL = 'zkzok.whatsappSignup';

/** What the window was opened with. */
let opened: string[] = [];

beforeEach(() => {
  resetFakeApps();
  resetFakeWhatsapp();
  resetFakeNotifications();
  resetFakeDomains();
  fakeCatalog.level = 'edit';
  opened = [];
  stubApi({ signedIn: true });
  vi.spyOn(window, 'open').mockImplementation((url) => {
    opened.push(String(url));
    return null;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/**
 * Answers as the connect window does, on its channel.
 *
 * @param answer - What the window sends.
 */
function answerFromWindow(answer: Record<string, unknown>): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(answer);
  channel.close();
}

/**
 * Opens the connect window from the page and reads the state it was given.
 *
 * @returns The state.
 */
async function openConnectWindow(): Promise<string> {
  await userEvent.click(await screen.findByRole('button', { name: 'Connect with Meta' }));
  expect(await screen.findByText('Finish the steps in Meta’s window…')).toBeInTheDocument();
  const url = new URL(opened.at(-1) ?? '', 'http://admin.test');
  expect(url.pathname).toBe('/api/messaging/v1/whatsapp/signup');
  expect(url.searchParams.get('lang')).toBe('en');
  return url.searchParams.get('state') ?? '';
}

describe('connecting a WhatsApp number', () => {
  it('connects with what the window returns, ignoring another state, then shows the templates', async () => {
    addFakeInstallation('whatsapp');
    renderAdmin(PAGE);
    expect(await screen.findByText('Not connected', { exact: true })).toBeInTheDocument();
    expect(screen.getByText('Simulator: no real Meta account is used.')).toBeInTheDocument();
    const state = await openConnectWindow();
    expect(state).toMatch(/^[0-9a-f]{32}$/u);
    // Another window's answer is not this page's.
    answerFromWindow({
      state: 'f'.repeat(32),
      event: 'FINISH',
      code: 'x',
      wabaId: '1',
      phoneNumberId: '2',
    });
    answerFromWindow({
      state,
      event: 'FINISH',
      code: 'sim_abc',
      wabaId: '111111111111111',
      phoneNumberId: '222222222222222',
    });
    expect(await screen.findByText('Your WhatsApp number is connected.')).toBeInTheDocument();
    expect(fakeWhatsapp.connects).toEqual([
      {
        storeId: 'store-done',
        code: 'sim_abc',
        wabaId: '111111111111111',
        phoneNumberId: '222222222222222',
      },
    ]);
    expect(await screen.findByText('+962 79 000 0000')).toBeInTheDocument();
    expect(screen.getByText('Connected', { exact: true })).toBeInTheDocument();
    expect(screen.getAllByText('In review')).toHaveLength(10);
    expect(screen.queryByRole('button', { name: 'Send again for review' })).toBeNull();
  });

  it('says when Meta refuses the code, and when the window is cancelled', async () => {
    addFakeInstallation('whatsapp');
    renderAdmin(PAGE);
    let state = await openConnectWindow();
    answerFromWindow({
      state,
      event: 'FINISH',
      code: 'sim_expired',
      wabaId: '1',
      phoneNumberId: '2',
    });
    expect(
      await screen.findByText(
        'Meta didn’t accept the connection, or this number is connected to another store. Try again.',
      ),
    ).toBeInTheDocument();
    expect(fakeApps.connections).toEqual([]);
    state = await openConnectWindow();
    answerFromWindow({ state, event: 'CANCEL' });
    expect(await screen.findByText('Connecting was cancelled.')).toBeInTheDocument();
    expect(screen.queryByText('Finish the steps in Meta’s window…')).toBeNull();
  });

  it('says WhatsApp numbers are not available without the platform’s Meta app', async () => {
    addFakeInstallation('whatsapp');
    fakeWhatsapp.simulated = null;
    renderAdmin(PAGE);
    expect(await screen.findByText('WhatsApp numbers aren’t available yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Connect with Meta' })).toBeNull();
  });
});

describe('a connected WhatsApp number', () => {
  it('sends a rejected template again and shows the latest messages with their delivery', async () => {
    addFakeInstallation('whatsapp');
    addFakeWhatsappNumber();
    setFakeWhatsappTemplates('approved', { 'order_shipped:ar': 'rejected' });
    fakeWhatsapp.sends = [
      {
        id: '2',
        purpose: 'shippingUpdate',
        recipientMask: '+962•••••4567',
        status: 'sent',
        deliveryStatus: 'read',
        sentAt: '2026-12-29T10:00:00.000Z',
        deliveryUpdatedAt: '2026-12-29T10:05:00.000Z',
      },
      {
        id: '1',
        purpose: 'orderConfirmation',
        recipientMask: '+962•••••4567',
        status: 'sent',
        deliveryStatus: null,
        sentAt: '2026-12-29T09:00:00.000Z',
        deliveryUpdatedAt: null,
      },
    ];
    renderAdmin(PAGE);
    expect(await screen.findByText('Rejected')).toBeInTheDocument();
    expect(screen.getByText('INVALID_FORMAT')).toBeInTheDocument();
    expect(screen.getByText('Read')).toBeInTheDocument();
    expect(screen.getAllByText('+962•••••4567')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Send again for review' }));
    expect(await screen.findByText('The templates were sent to Meta again.')).toBeInTheDocument();
    expect(fakeWhatsapp.retries).toBe(1);
    expect(await screen.findByText('In review')).toBeInTheDocument();
    expect(screen.queryByText('Rejected')).toBeNull();
  });

  it('lets a person who can only view read the number, not change it', async () => {
    addFakeInstallation('whatsapp');
    addFakeWhatsappNumber();
    setFakeWhatsappTemplates('approved', { 'cart_reminder:en': 'failed' });
    fakeCatalog.level = 'view';
    renderAdmin(PAGE);
    expect(await screen.findByText('+962 79 000 0000')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send again for review' })).toBeNull();
  });
});

describe('the notifications screen with a WhatsApp number (47)', () => {
  it('says which number sends, and shows each message’s template review by its switch', async () => {
    addFakeWhatsappNumber();
    setFakeWhatsappTemplates('approved', { 'order_shipped:ar': 'rejected' });
    renderAdmin('/s/store-done/settings/notifications');
    expect(
      await screen.findByText(matchReading('WhatsApp: from your number +962 79 000 0000')),
    ).toBeInTheDocument();
    expect(
      await screen.findByLabelText(matchReading('WhatsApp template for Shipping update: Rejected')),
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(matchReading('WhatsApp template for Order confirmation: Approved')),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'WhatsApp number' })).toHaveAttribute(
      'href',
      '/s/store-done/apps/whatsapp',
    );
  });

  it('says the platform’s number sends while the store has none, with no badges', async () => {
    renderAdmin('/s/store-done/settings/notifications');
    expect(
      await screen.findByText('WhatsApp: from the platform’s number', { exact: true }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Approved')).toBeNull();
  });
});

describe('the WhatsApp parts', () => {
  it('reads a message’s least ready language, and only this page’s window answers', () => {
    const templates = [
      { message: 'orderConfirmation', status: 'approved' },
      { message: 'orderConfirmation', status: 'pending' },
      { message: 'shippingUpdate', status: 'approved' },
    ] as const;
    expect(readWhatsappMessageStatus(templates, 'orderConfirmation')).toBe('pending');
    expect(readWhatsappMessageStatus(templates, 'shippingUpdate')).toBe('approved');
    expect(readWhatsappMessageStatus(templates, 'orderRefunded')).toBeNull();
    expect(readWhatsappSignupAnswer({ state: 's', event: 'ERROR' }, 's')).toBe('ERROR');
    expect(readWhatsappSignupAnswer({ state: 'other', event: 'CANCEL' }, 's')).toBeNull();
    expect(readWhatsappSignupAnswer({ state: 's', event: 'FINISH', code: 1 }, 's')).toBeNull();
    expect(readWhatsappSignupAnswer('text', 's')).toBeNull();
  });
});
