// The notifications' pure rules (docs/tasks/P4-02-events-notifications.md): phone numbers as
// typed (Arabic digits, 00 prefix, spaces) become E.164; recipients are masked for the log
// and hashed for the limits.
import { describe, expect, it } from 'vitest';
import {
  hashNotificationRecipient,
  maskEmailAddress,
  maskPhoneNumber,
  normalizePhoneNumber,
} from '../src/modules/notifications/rules.ts';
import { readNotificationsConfig } from '../src/modules/notifications/config.ts';

describe('normalizePhoneNumber', () => {
  it('reads international numbers as typed', () => {
    expect(normalizePhoneNumber('+962 79 123 4567')).toBe('+962791234567');
    expect(normalizePhoneNumber('00962-79-123-4567')).toBe('+962791234567');
    expect(normalizePhoneNumber('٠٠٩٦٢٧٩١٢٣٤٥٦٧')).toBe('+962791234567');
    expect(normalizePhoneNumber('(+966) 50 123 4567')).toBe('+966501234567');
  });

  it('refuses what is not an international number', () => {
    for (const text of [
      '',
      '0791234567',
      '+12',
      '+9627912345678901',
      '+962 79 abc',
      '++962791234567',
    ])
      expect(normalizePhoneNumber(text), text).toBeNull();
  });
});

describe('masking and hashing', () => {
  it('keeps only the country code and last digits of a phone', () => {
    expect(maskPhoneNumber('+962791234567')).toBe('+962•••••4567');
  });

  it('keeps the first letter and the domain of an email', () => {
    expect(maskEmailAddress('rana@example.com')).toBe('r•••@example.com');
  });

  it('hashes the same recipient the same way, whatever its case', () => {
    expect(hashNotificationRecipient('Rana@Example.com')).toBe(
      hashNotificationRecipient('rana@example.com'),
    );
    expect(hashNotificationRecipient('+962791234567')).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe('readNotificationsConfig', () => {
  it('uses the local inbox by default', () => {
    expect(readNotificationsConfig({})).toMatchObject({
      WHATSAPP_PROVIDER: 'local',
      SMS_PROVIDER: 'local',
    });
  });

  it('refuses Meta without its version, number id and token', () => {
    expect(() => readNotificationsConfig({ WHATSAPP_PROVIDER: 'meta' })).toThrow();
    expect(
      readNotificationsConfig({
        WHATSAPP_PROVIDER: 'meta',
        WHATSAPP_API_VERSION: 'v26.0',
        WHATSAPP_PHONE_NUMBER_ID: '1234567890',
        WHATSAPP_ACCESS_TOKEN: 'a'.repeat(40),
      }).WHATSAPP_PROVIDER,
    ).toBe('meta');
  });
});
