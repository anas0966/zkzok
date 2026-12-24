// Tax rules (docs/tasks/P4-03-sales-settings.md, P4-03d): a tax region's input is checked,
// its status follows its rate and registration, and the checkout finds the tax of an amount,
// included in it or added to it, rounded to the currency's smallest unit.
import { describe, expect, it } from 'vitest';
import {
  calculateTaxAmount,
  describeTaxRegionStatus,
  parsePercentToBasisPoints,
  parseTaxRegionInput,
  selectTaxRegion,
} from '../src/modules/checkout/tax-rules.ts';

/**
 * Reads the field a refused input names.
 *
 * @param input - The input.
 * @returns The refusal's field.
 */
function readRefusedField(input: Parameters<typeof parseTaxRegionInput>[0]): string | undefined {
  try {
    parseTaxRegionInput(input);
  } catch (error) {
    return (error as { field?: string }).field;
  }
  return undefined;
}

describe('parseTaxRegionInput', () => {
  it('keeps a region sent without a registration number as none', () => {
    expect(
      parseTaxRegionInput({ country: 'JO', taxName: 'GST', rateBasisPoints: 1600 }),
    ).toMatchObject({ registrationNumber: null });
  });

  it('trims and upper-cases, and keeps an empty registration as none', () => {
    expect(
      parseTaxRegionInput({
        country: 'jo',
        taxName: ' GST ',
        rateBasisPoints: 1600,
        registrationNumber: ' JO 1234 5678 ',
      }),
    ).toEqual({
      country: 'JO',
      taxName: 'GST',
      rateBasisPoints: 1600,
      registrationNumber: 'JO 1234 5678',
    });
    expect(
      parseTaxRegionInput({
        country: 'KW',
        taxName: 'VAT',
        rateBasisPoints: 0,
        registrationNumber: ' ',
      }),
    ).toMatchObject({ registrationNumber: null });
  });

  it.each([
    [{ country: 'XX' }, 'country'],
    [{ taxName: '' }, 'taxName'],
    [{ taxName: 'x'.repeat(21) }, 'taxName'],
    [{ rateBasisPoints: -1 }, 'rateBasisPoints'],
    [{ rateBasisPoints: 10001 }, 'rateBasisPoints'],
    [{ rateBasisPoints: 15.5 }, 'rateBasisPoints'],
    [{ registrationNumber: 'x'.repeat(41) }, 'registrationNumber'],
  ])('refuses %j on %s', (change, field) => {
    expect(
      readRefusedField({ country: 'JO', taxName: 'GST', rateBasisPoints: 1600, ...change }),
    ).toBe(field);
  });
});

describe('parsePercentToBasisPoints', () => {
  it('reads a typed percent with up to two decimals, in Arabic digits too', () => {
    expect(parsePercentToBasisPoints('16')).toBe(1600);
    expect(parsePercentToBasisPoints('7.75')).toBe(775);
    expect(parsePercentToBasisPoints('١٥٫٥')).toBe(1550);
    expect(parsePercentToBasisPoints(' 0 ')).toBe(0);
    expect(parsePercentToBasisPoints('7.755')).toBeNull();
    expect(parsePercentToBasisPoints('101')).toBeNull();
    expect(parsePercentToBasisPoints('abc')).toBeNull();
    expect(parsePercentToBasisPoints('')).toBeNull();
  });
});

describe('describeTaxRegionStatus and selectTaxRegion', () => {
  const jordan = {
    country: 'JO',
    taxName: 'GST',
    rateBasisPoints: 1600,
    registrationNumber: 'JO 1',
  };
  const saudi = { country: 'SA', taxName: 'VAT', rateBasisPoints: 1500, registrationNumber: null };
  const kuwait = { country: 'KW', taxName: 'VAT', rateBasisPoints: 0, registrationNumber: null };

  it('collects only with a rate and a registration', () => {
    expect(describeTaxRegionStatus(jordan)).toBe('collecting');
    expect(describeTaxRegionStatus(saudi)).toBe('needsRegistration');
    expect(describeTaxRegionStatus(kuwait)).toBe('noTax');
  });

  it('picks the region of a country only while it collects', () => {
    const regions = [jordan, saudi, kuwait];
    expect(selectTaxRegion(regions, 'JO')).toBe(jordan);
    expect(selectTaxRegion(regions, 'SA')).toBeNull();
    expect(selectTaxRegion(regions, 'EG')).toBeNull();
  });
});

describe('calculateTaxAmount', () => {
  it('finds the tax included in an amount', () => {
    // 116.000 JOD at 16% includes 16.000 JOD.
    expect(calculateTaxAmount({ amount: 116_000, rateBasisPoints: 1600, included: true })).toBe(
      16_000,
    );
  });

  it('adds the tax to an amount', () => {
    expect(calculateTaxAmount({ amount: 100_000, rateBasisPoints: 1600, included: false })).toBe(
      16_000,
    );
  });

  it('rounds half up to the smallest unit, and is zero without a rate', () => {
    // 5% of 10 is 0.5 → 1; 5/105 of 21 is exactly 1.
    expect(calculateTaxAmount({ amount: 10, rateBasisPoints: 500, included: false })).toBe(1);
    expect(calculateTaxAmount({ amount: 21, rateBasisPoints: 500, included: true })).toBe(1);
    expect(calculateTaxAmount({ amount: 999, rateBasisPoints: 0, included: true })).toBe(0);
  });

  it('stays exact on large amounts', () => {
    expect(
      calculateTaxAmount({ amount: 1_000_000_000_000, rateBasisPoints: 1500, included: false }),
    ).toBe(150_000_000_000);
  });
});
