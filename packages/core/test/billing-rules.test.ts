// The billing module's pure rules (docs/tasks/P5-12-billing.md, ADR-0035): calendar months,
// periods, the prorated difference of a plan change, the dunning schedule, plan limits and
// invoice numbers.
import { describe, expect, it } from 'vitest';
import {
  addCalendarMonths,
  calculatePeriodEnd,
  calculateProration,
  findDueDunningStep,
  formatInvoiceNumber,
  listPlanExcess,
  readPlanPrice,
  type BillingPlan,
} from '../src/modules/billing/rules.ts';
import { hasRoomInPlan } from '../src/plan-limits.ts';

const PRO: BillingPlan = {
  id: 'pro',
  monthlyCents: 7900,
  yearlyCents: 75_900,
  trialDays: 14,
  staffSeats: 15,
  locations: 5,
};
const BASIC: BillingPlan = { ...PRO, id: 'basic', monthlyCents: 2900, staffSeats: 1, locations: 2 };
const ADVANCED: BillingPlan = { ...PRO, id: 'advanced', staffSeats: null, locations: 10 };

describe('billing periods', () => {
  it('adds months as a calendar does, the 31st becoming a shorter month’s last day', () => {
    expect(addCalendarMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T10:00:00.000Z',
    );
    expect(addCalendarMonths(new Date('2028-01-31T10:00:00Z'), 1).toISOString()).toBe(
      '2028-02-29T10:00:00.000Z',
    );
    expect(addCalendarMonths(new Date('2026-12-12T00:00:00Z'), 1).toISOString()).toBe(
      '2027-01-12T00:00:00.000Z',
    );
    expect(addCalendarMonths(new Date('2026-03-31T00:00:00Z'), -1).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
  });

  it('ends a monthly period a month on, a yearly one a year on, and prices each', () => {
    const start = new Date('2026-12-12T00:00:00Z');
    expect(calculatePeriodEnd(start, 'monthly').toISOString()).toBe('2027-01-12T00:00:00.000Z');
    expect(calculatePeriodEnd(start, 'yearly').toISOString()).toBe('2027-12-12T00:00:00.000Z');
    expect(readPlanPrice(PRO, 'monthly')).toBe(7900);
    expect(readPlanPrice(PRO, 'yearly')).toBe(75_900);
  });
});

describe('calculateProration', () => {
  const periodStart = new Date('2026-12-01T00:00:00Z');
  const periodEnd = new Date('2026-12-31T00:00:00Z');

  it('credits the unused part and charges the new plan for the rest, rounding for the store', () => {
    // Pro to Basic with 7 of 30 days left (screen 92): 79 × 7/30 = 18.433 → 18.44 back.
    const change = calculateProration({
      paidCents: 7900,
      newCents: 2900,
      periodStart,
      periodEnd,
      now: new Date('2026-12-24T00:00:00Z'),
    });
    expect(change).toEqual({ creditCents: 1844, chargeCents: 676, remainingDays: 7 });
  });

  it('gives nothing back once the period is over, and everything at its start', () => {
    expect(
      calculateProration({
        paidCents: 7900,
        newCents: 29_900,
        periodStart,
        periodEnd,
        now: new Date('2027-01-05T00:00:00Z'),
      }),
    ).toEqual({ creditCents: 0, chargeCents: 0, remainingDays: 0 });
    expect(
      calculateProration({
        paidCents: 7900,
        newCents: 29_900,
        periodStart,
        periodEnd,
        now: periodStart,
      }),
    ).toEqual({ creditCents: 7900, chargeCents: 29_900, remainingDays: 30 });
  });
});

describe('findDueDunningStep', () => {
  const failedAt = new Date('2026-12-01T09:00:00Z');
  const at = (days: number) => new Date(failedAt.getTime() + days * 24 * 60 * 60 * 1000);

  it('tells the owner at once, retries on days 3 and 7, and locks on day 10', () => {
    expect(findDueDunningStep(failedAt, 0, at(0))).toEqual({ step: 'notice', index: 0 });
    expect(findDueDunningStep(failedAt, 1, at(2))).toBeNull();
    expect(findDueDunningStep(failedAt, 1, at(3))).toEqual({ step: 'retry', index: 1 });
    expect(findDueDunningStep(failedAt, 2, at(7))).toEqual({ step: 'retry', index: 2 });
    expect(findDueDunningStep(failedAt, 3, at(10))).toEqual({ step: 'lock', index: 3 });
    expect(findDueDunningStep(failedAt, 4, at(90))).toBeNull();
  });

  it('skips to the latest step after a long pause (a worker down for days)', () => {
    expect(findDueDunningStep(failedAt, 1, at(12))).toEqual({ step: 'lock', index: 3 });
  });
});

describe('plan limits', () => {
  it('lists what passes a smaller plan’s limits, and nothing on an unlimited one', () => {
    expect(listPlanExcess(BASIC, { staffSeats: 6, locations: 3 })).toEqual([
      { limit: 'staffSeats', excess: 5 },
      { limit: 'locations', excess: 1 },
    ]);
    expect(listPlanExcess(PRO, { staffSeats: 6, locations: 3 })).toEqual([]);
    expect(listPlanExcess(ADVANCED, { staffSeats: 500, locations: 3 })).toEqual([]);
  });

  it('lets one more in only while it fits', () => {
    expect(hasRoomInPlan(BASIC.staffSeats, 0)).toBe(true);
    expect(hasRoomInPlan(BASIC.staffSeats, 1)).toBe(false);
    expect(hasRoomInPlan(ADVANCED.staffSeats, 10_000)).toBe(true);
  });
});

describe('formatInvoiceNumber', () => {
  it('writes the year and at least three digits', () => {
    expect(formatInvoiceNumber(2026, 11)).toBe('INV-2026-011');
    expect(formatInvoiceNumber(2027, 1234)).toBe('INV-2027-1234');
  });
});
