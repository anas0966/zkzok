// The payment webhooks' signature (P5-05, ADR-0030): genuine and recent only, compared in
// constant time.
import { describe, expect, it } from 'vitest';
import { signWebhookBody, verifyWebhookSignature } from '../src/payments.ts';

const SECRET = 'whsec_test_secret';
const BODY = '{"id":"evt_1","type":"payment.succeeded"}';
const NOW = new Date('2026-12-26T10:00:00Z');

describe('webhook signatures', () => {
  it('accepts a genuine, recent signature', () => {
    expect(verifyWebhookSignature(SECRET, BODY, signWebhookBody(SECRET, BODY, NOW), NOW)).toBe(
      true,
    );
  });

  it('refuses another body, another secret, an old or future time, and broken headers', () => {
    const header = signWebhookBody(SECRET, BODY, NOW);
    expect(verifyWebhookSignature(SECRET, `${BODY} `, header, NOW)).toBe(false);
    expect(verifyWebhookSignature('other', BODY, header, NOW)).toBe(false);
    const later = new Date(NOW.getTime() + 301_000);
    expect(verifyWebhookSignature(SECRET, BODY, header, later)).toBe(false);
    const earlier = new Date(NOW.getTime() - 301_000);
    expect(verifyWebhookSignature(SECRET, BODY, header, earlier)).toBe(false);
    expect(verifyWebhookSignature(SECRET, BODY, null, NOW)).toBe(false);
    expect(verifyWebhookSignature(SECRET, BODY, 't=abc,v1=00', NOW)).toBe(false);
    expect(verifyWebhookSignature(SECRET, BODY, header.replace(/v1=./u, 'v1=0'), NOW)).toBe(
      header.includes('v1=0'),
    );
  });
});
