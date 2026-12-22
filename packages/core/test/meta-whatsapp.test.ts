// The Meta Cloud API sender (docs/tasks/P4-02-events-notifications.md, "مرجع Meta Cloud API"):
// the request follows the documented shape for a copy-code authentication template, and the
// documented error codes decide whether the router moves on or retries.
import { describe, expect, it, vi } from 'vitest';
import { createMetaWhatsappChannel } from '../src/modules/notifications/meta-whatsapp.ts';
import { NotificationSendError } from '../src/modules/notifications/channels.ts';

const MESSAGE = {
  to: '+962791234567',
  purpose: 'codConfirmation',
  locale: 'ar',
  text: 'رمز التأكيد 123456',
  whatsappTemplate: { name: 'cod_code', language: 'ar', code: '123456' },
} as const;

/**
 * Builds a fake `fetch` answering one JSON body with a status.
 *
 * @param status - HTTP status.
 * @param body - JSON answer.
 * @returns The fake.
 */
function answerWith(status: number, body: unknown) {
  return vi.fn(() => Promise.resolve(Response.json(body, { status })));
}

describe('createMetaWhatsappChannel', () => {
  it('sends the documented template request and reads the message id', async () => {
    const fetcher = answerWith(200, {
      messaging_product: 'whatsapp',
      contacts: [{ input: '+962791234567', wa_id: '962791234567' }],
      messages: [{ id: 'wamid.ABC' }],
    });
    const channel = createMetaWhatsappChannel({
      apiVersion: 'v26.0',
      phoneNumberId: '1234567890',
      accessToken: 'token-value',
      fetcher,
    });
    await expect(channel.send(MESSAGE)).resolves.toEqual({ providerMessageId: 'wamid.ABC' });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://graph.facebook.com/v26.0/1234567890/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      authorization: 'Bearer token-value',
      'content-type': 'application/json',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '962791234567',
      type: 'template',
      template: {
        name: 'cod_code',
        language: { code: 'ar' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: '123456' }] },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: '123456' }],
          },
        ],
      },
    });
  });

  it('marks a number not on WhatsApp as permanent, and a rate limit as temporary', async () => {
    const options = { apiVersion: 'v26.0', phoneNumberId: '1', accessToken: 't' };
    const notOnWhatsapp = createMetaWhatsappChannel({
      ...options,
      fetcher: answerWith(400, { error: { code: 131026, message: 'Message undeliverable' } }),
    });
    await expect(notOnWhatsapp.send(MESSAGE)).rejects.toMatchObject({
      permanent: true,
      code: 'whatsapp_131026',
    });
    const limited = createMetaWhatsappChannel({
      ...options,
      fetcher: answerWith(429, { error: { code: 130429, message: 'Rate limit hit' } }),
    });
    await expect(limited.send(MESSAGE)).rejects.toMatchObject({ permanent: false });
    const offline = createMetaWhatsappChannel({
      ...options,
      fetcher: vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    });
    await expect(offline.send(MESSAGE)).rejects.toBeInstanceOf(NotificationSendError);
  });

  it('refuses a message without a template (business-initiated messages need one)', async () => {
    const channel = createMetaWhatsappChannel({
      apiVersion: 'v26.0',
      phoneNumberId: '1',
      accessToken: 't',
      fetcher: answerWith(200, {}),
    });
    const plain = {
      to: MESSAGE.to,
      purpose: MESSAGE.purpose,
      locale: MESSAGE.locale,
      text: MESSAGE.text,
    };
    await expect(channel.send(plain)).rejects.toMatchObject({
      permanent: true,
    });
  });
});
