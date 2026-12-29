// The billing screens' small rules (docs/tasks/P5-12-billing.md, part 2): which bank refusals
// have their own message, how full a plan's limit is, and which plans the address may name.
import { describe, expect, it } from 'vitest';
import { calculateUsagePercent, readDeclineKey } from '../src/billing-page.tsx';
import { readPlanParam } from '../src/plan-change-page.tsx';

describe('billing screens', () => {
  it('names the refusals it knows, and calls the rest the bank’s refusal', () => {
    expect(readDeclineKey('insufficient_funds')).toBe('insufficient_funds');
    expect(readDeclineKey('authentication_failed')).toBe('authentication_failed');
    expect(readDeclineKey('do_not_honor')).toBe('other');
    expect(readDeclineKey(null)).toBe('other');
  });

  it('fills a limit’s bar up to its end, and leaves an unlimited one empty', () => {
    expect(calculateUsagePercent(6, 15)).toBe(40);
    expect(calculateUsagePercent(20, 15)).toBe(100);
    expect(calculateUsagePercent(3, null)).toBe(0);
    expect(calculateUsagePercent(0, 0)).toBe(0);
  });

  it('takes only a plan a store may choose from the address', () => {
    expect(readPlanParam('basic')).toBe('basic');
    expect(readPlanParam('pause')).toBeNull();
    expect(readPlanParam(undefined)).toBeNull();
  });
});
