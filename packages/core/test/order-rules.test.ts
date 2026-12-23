// Order rules (docs/tasks/P4-05-checkout.md, P4-05a): the shopper's details checked against
// the store's checkout settings and markets, the order's totals with tax included or added,
// the cash-on-delivery code, and the order's tracking token.
import { describe, expect, it } from 'vitest';
import {
  calculateOrderTotals,
  createConfirmationCode,
  createTrackingToken,
  hashConfirmationCode,
  hashTrackingToken,
  isConfirmationCodeMatch,
  parseCheckoutDetails,
  type CheckoutDetailsInput,
} from '../src/modules/orders/rules.ts';

const SETTINGS = {
  contactMethod: 'phoneOrEmail',
  companyField: 'hidden',
  postalCodeField: 'optional',
  orderNotes: true,
} as const;

/**
 * Builds valid details, changed per test.
 *
 * @param change - What the test changes.
 * @returns The details.
 */
function buildDetails(change: Partial<CheckoutDetailsInput> = {}): CheckoutDetailsInput {
  return {
    email: ' Ahmad@Example.com ',
    phone: '+962 ٧٩ ٠٠٠ ٠٠٠٠',
    firstName: ' Ahmad ',
    lastName: 'Saleh',
    address1: 'Rainbow St 12',
    city: 'Amman',
    region: 'jo-am',
    country: 'JO',
    ...change,
  };
}

/**
 * Reads the field refused details name.
 *
 * @param details - The details.
 * @param settings - The checkout settings.
 * @returns The refusal's field.
 */
function readRefusedField(
  details: CheckoutDetailsInput,
  settings: Parameters<typeof parseCheckoutDetails>[1]['settings'] = SETTINGS,
): string | undefined {
  try {
    parseCheckoutDetails(details, { settings, countries: ['JO', 'SA'] });
  } catch (error) {
    return (error as { field?: string }).field;
  }
  return undefined;
}

describe('parseCheckoutDetails', () => {
  it('normalizes the phone (Arabic digits too), the email and the region', () => {
    expect(parseCheckoutDetails(buildDetails(), { settings: SETTINGS, countries: ['JO'] })).toEqual(
      {
        email: 'ahmad@example.com',
        phone: '+962790000000',
        firstName: 'Ahmad',
        lastName: 'Saleh',
        company: null,
        address1: 'Rainbow St 12',
        address2: null,
        city: 'Amman',
        region: 'JO-AM',
        postalCode: null,
        country: 'JO',
        note: null,
        marketingConsent: false,
      },
    );
  });

  it.each([
    [{ phone: '123' }, 'phone'],
    [{ email: 'not-an-email' }, 'email'],
    [{ firstName: '' }, 'firstName'],
    [{ address1: ' ' }, 'address1'],
    [{ city: '' }, 'city'],
    [{ country: 'EG' }, 'country'],
    [{ region: null }, 'region'],
    [{ region: 'SA-01' }, 'region'],
    [{ note: 'x'.repeat(501) }, 'note'],
  ] satisfies [Partial<CheckoutDetailsInput>, string][])('refuses %j on %s', (change, field) => {
    expect(readRefusedField(buildDetails(change))).toBe(field);
  });

  it('asks for what the checkout settings require, and drops what they hide', () => {
    const strict = {
      contactMethod: 'email',
      companyField: 'required',
      postalCodeField: 'required',
      orderNotes: false,
    } as const;
    expect(readRefusedField(buildDetails({ email: null }), strict)).toBe('email');
    expect(readRefusedField(buildDetails({ company: 'UT' }), strict)).toBe('postalCode');
    expect(readRefusedField(buildDetails({ postalCode: '11181' }), strict)).toBe('company');
    const parsed = parseCheckoutDetails(buildDetails({ company: 'Hidden Co', note: 'Hi' }), {
      settings: { ...SETTINGS, orderNotes: false },
      countries: ['JO'],
    });
    expect(parsed).toMatchObject({ company: null, note: null });
  });
});

describe('calculateOrderTotals', () => {
  it('takes the tax out of prices that include it, on shipping too when asked', () => {
    // 100.000 + 3.000 shipping + 2.000 COD at 16% included: 105 × 16/116 = 14.483.
    expect(
      calculateOrderTotals({
        subtotal: 100_000,
        shipping: 3_000,
        codFee: 2_000,
        taxRateBasisPoints: 1_600,
        pricesIncludeTax: true,
        chargeTaxOnShipping: true,
      }),
    ).toEqual({
      subtotal: 100_000,
      shipping: 3_000,
      codFee: 2_000,
      tax: 14_483,
      taxIncluded: true,
      total: 105_000,
    });
  });

  it('adds the tax to prices without it, and leaves shipping out when asked', () => {
    expect(
      calculateOrderTotals({
        subtotal: 100_000,
        shipping: 3_000,
        codFee: 0,
        taxRateBasisPoints: 1_600,
        pricesIncludeTax: false,
        chargeTaxOnShipping: false,
      }),
    ).toEqual({
      subtotal: 100_000,
      shipping: 3_000,
      codFee: 0,
      tax: 16_000,
      taxIncluded: false,
      total: 119_000,
    });
  });

  it('charges no tax where the store does not collect it', () => {
    expect(
      calculateOrderTotals({
        subtotal: 50_000,
        shipping: 0,
        codFee: 0,
        taxRateBasisPoints: null,
        pricesIncludeTax: true,
        chargeTaxOnShipping: true,
      }),
    ).toMatchObject({ tax: 0, total: 50_000 });
  });
});

describe('codes and tokens', () => {
  const key = Buffer.alloc(32, 7);

  it('makes 6-digit codes, kept only as an HMAC for their order', () => {
    const code = createConfirmationCode();
    expect(code).toMatch(/^\d{6}$/u);
    const hash = hashConfirmationCode(key, 'order-1', code);
    expect(hash).not.toContain(code);
    expect(isConfirmationCodeMatch(key, 'order-1', code, hash)).toBe(true);
    expect(isConfirmationCodeMatch(key, 'order-2', code, hash)).toBe(false);
    expect(
      isConfirmationCodeMatch(key, 'order-1', '000000' === code ? '111111' : '000000', hash),
    ).toBe(false);
    // Arabic digits are the same code.
    const arabic = code.replace(/\d/gu, (digit) => String.fromCodePoint(0x0660 + Number(digit)));
    expect(isConfirmationCodeMatch(key, 'order-1', arabic, hash)).toBe(true);
  });

  it('gives an order the same long tracking token every time, kept by its fingerprint', () => {
    const token = createTrackingToken(key, 'order-1');
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(createTrackingToken(key, 'order-1')).toBe(token);
    expect(createTrackingToken(key, 'order-2')).not.toBe(token);
    expect(createTrackingToken(Buffer.alloc(32, 8), 'order-1')).not.toBe(token);
    expect(hashTrackingToken(token)).toMatch(/^[0-9a-f]{64}$/u);
  });
});
