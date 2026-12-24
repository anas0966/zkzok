// The stores' money formatting (P2-04, ADR-0016) where the tests of its callers leave it: a
// single price and a range of prices (P4-12: amounts covered whole).
import { describe, expect, it } from 'vitest';
import { formatMinorAmount, formatMinorRange } from '../src/modules/stores/money.ts';

describe('formatMinorRange', () => {
  it('shows one price when the variants agree, and a range when they differ', () => {
    const one = formatMinorAmount('en', 25_000, 'JOD');
    expect(formatMinorRange('en', 25_000, 25_000, 'JOD')).toBe(one);
    expect(formatMinorRange('en', 25_000, 27_500, 'JOD')).toBe(
      `${one} – ${formatMinorAmount('en', 27_500, 'JOD')}`,
    );
  });
});
