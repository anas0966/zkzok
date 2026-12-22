// The notification router against the real test database and Mailpit
// (docs/tasks/P4-02-events-notifications.md): the local WhatsApp and SMS channels write to
// Mailpit; a permanent failure moves to the next channel; each attempt is logged masked, for
// its own store only; a recipient asked too often is refused.
import { createSmtpMailer } from '../src/modules/mail/index.ts';
import { waitForEmail } from '@zkzok/testing';
import { afterAll, describe, expect, it } from 'vitest';
import {
  NotificationLimitError,
  NotificationSendError,
  createLocalMessageChannel,
  listNotificationSends,
  sendNotification,
  type NotificationChannel,
} from '../src/modules/notifications/index.ts';
import { client, createCatalogStore } from './store-harness.ts';

const mailer = createSmtpMailer({
  url: process.env['SMTP_URL'] ?? 'smtp://127.0.0.1:1025',
  from: 'zkzok <no-reply@zkzok.test>',
});

afterAll(() => {
  mailer.close();
});

/**
 * Makes a phone number no other test uses.
 *
 * @returns An E.164 number.
 */
function createTestPhone(): string {
  return `+9627${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
}

/** A channel that always fails, permanently. */
const BROKEN_WHATSAPP: NotificationChannel = {
  name: 'whatsapp',
  send: () => Promise.reject(new NotificationSendError('whatsapp_131026', true)),
};

describe('sendNotification', () => {
  it('sends a WhatsApp message to the local inbox', async () => {
    const { storeId } = await createCatalogStore();
    const phone = createTestPhone();
    const result = await sendNotification(
      { client, channels: [createLocalMessageChannel(mailer, 'whatsapp')] },
      {
        storeId,
        purpose: 'codConfirmation',
        recipient: { phone },
        channels: ['whatsapp'],
        message: { locale: 'ar', text: 'رمز التأكيد 482913' },
      },
    );
    expect(result.channel).toBe('whatsapp');
    const email = await waitForEmail(`${phone.slice(1)}@whatsapp.local`);
    expect(email.text).toContain('482913');
  });

  it('moves to SMS when WhatsApp cannot deliver, and logs both masked', async () => {
    const { storeId } = await createCatalogStore();
    const phone = createTestPhone();
    const result = await sendNotification(
      { client, channels: [BROKEN_WHATSAPP, createLocalMessageChannel(mailer, 'sms')] },
      {
        storeId,
        purpose: 'codConfirmation',
        recipient: { phone },
        channels: ['whatsapp', 'sms'],
        message: { locale: 'ar', text: 'رمز التأكيد 777111' },
      },
    );
    expect(result.channel).toBe('sms');
    expect((await waitForEmail(`${phone.slice(1)}@sms.local`)).text).toContain('777111');
    const sends = await listNotificationSends(client, storeId);
    expect(sends.map((send) => [send.channel, send.status, send.errorCode])).toEqual([
      ['sms', 'sent', null],
      ['whatsapp', 'failed', 'whatsapp_131026'],
    ]);
    for (const send of sends) {
      expect(send.recipientMask).not.toContain(phone.slice(5, 9));
      expect(JSON.stringify(send)).not.toContain('777111');
    }
  });

  it('refuses a recipient asked too often, before sending', async () => {
    const { storeId } = await createCatalogStore();
    const phone = createTestPhone();
    const deps = { client, channels: [createLocalMessageChannel(mailer, 'sms')] };
    const request = {
      storeId,
      purpose: 'codConfirmation' as const,
      recipient: { phone },
      channels: ['sms' as const],
      message: { locale: 'ar' as const, text: 'رمز' },
      limit: { count: 2, minutes: 60 },
    };
    await sendNotification(deps, request);
    await sendNotification(deps, request);
    await expect(sendNotification(deps, request)).rejects.toBeInstanceOf(NotificationLimitError);
    // Another store's limit is its own.
    const other = await createCatalogStore();
    await expect(
      sendNotification(deps, { ...request, storeId: other.storeId }),
    ).resolves.toMatchObject({
      channel: 'sms',
    });
  });

  it('fails when no channel can deliver', async () => {
    const { storeId } = await createCatalogStore();
    await expect(
      sendNotification(
        { client, channels: [BROKEN_WHATSAPP] },
        {
          storeId,
          purpose: 'codConfirmation',
          recipient: { phone: createTestPhone() },
          channels: ['whatsapp', 'sms'],
          message: { locale: 'ar', text: 'x' },
        },
      ),
    ).rejects.toBeInstanceOf(NotificationSendError);
  });

  it('keeps the log to its own store', async () => {
    const { storeId } = await createCatalogStore();
    const other = await createCatalogStore();
    await sendNotification(
      { client, channels: [createLocalMessageChannel(mailer, 'sms')] },
      {
        storeId,
        purpose: 'codConfirmation',
        recipient: { phone: createTestPhone() },
        channels: ['sms'],
        message: { locale: 'ar', text: 'x' },
      },
    );
    expect(await listNotificationSends(client, other.storeId)).toEqual([]);
  });
});
