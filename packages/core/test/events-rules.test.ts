// The outbox's pure rules (docs/tasks/P4-02-events-notifications.md, ADR-0028): which kinds
// are valid, and when a failed delivery is tried again.
import { describe, expect, it } from 'vitest';
import {
  OUTBOX_GIVE_UP_HOURS,
  calculateOutboxRetryAt,
  isOutboxEventKind,
} from '../src/modules/events/rules.ts';

describe('isOutboxEventKind', () => {
  it('takes a dotted name', () => {
    expect(isOutboxEventKind('order.created')).toBe(true);
    expect(isOutboxEventKind('order.paymentConfirmed')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const kind of [
      '',
      'order',
      'Order.created',
      'order..created',
      'order.created!',
      'a'.repeat(70) + '.b',
    ])
      expect(isOutboxEventKind(kind), kind).toBe(false);
  });
});

describe('calculateOutboxRetryAt', () => {
  const created = new Date('2026-12-22T10:00:00Z');

  it('waits longer after each attempt', () => {
    const now = new Date('2026-12-22T10:00:05Z');
    const delays = [1, 2, 3, 4, 5, 6, 9].map(
      (attempts) =>
        (calculateOutboxRetryAt(attempts, created, now)?.getTime() ?? 0) - now.getTime(),
    );
    expect(delays[0]).toBe(30_000);
    for (let index = 1; index < delays.length; index += 1)
      expect(delays[index]).toBeGreaterThanOrEqual(delays[index - 1] ?? 0);
    expect(delays.at(-1)).toBe(3_600_000);
  });

  it('gives up 48 hours after the event', () => {
    const late = new Date(created.getTime() + OUTBOX_GIVE_UP_HOURS * 3_600_000 - 10_000);
    expect(calculateOutboxRetryAt(20, created, late)).toBeNull();
    const early = new Date(created.getTime() + 3_600_000);
    expect(calculateOutboxRetryAt(20, created, early)).not.toBeNull();
  });
});
