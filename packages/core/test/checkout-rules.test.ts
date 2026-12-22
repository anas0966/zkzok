// The checkout module's rules (docs/tasks/P4-03-sales-settings.md, P4-03b): an IBAN is read
// as typed and checked (ISO 13616 mod 97), masked for display; the payment and checkout
// settings refuse what the screens cannot offer.
import { describe, expect, it } from 'vitest';
import {
  maskIban,
  normalizeIban,
  parseCheckoutSettingsInput,
  parsePaymentSettingsInput,
} from '../src/modules/checkout/rules.ts';

describe('normalizeIban', () => {
  it('reads an IBAN as typed: spaces, lower case, Arabic digits', () => {
    // ISO 13616's published example (GB) and a Jordanian one built with a valid check.
    expect(normalizeIban('gb82 west 1234 5698 7654 32')).toBe('GB82WEST12345698765432');
    expect(normalizeIban('JO94 CBJO 0010 0000 0000 0131 0003 02')).toBe(
      'JO94CBJO0010000000000131000302',
    );
    expect(normalizeIban('GB82 WEST ١٢٣٤ ٥٦٩٨ ٧٦٥٤ ٣٢')).toBe('GB82WEST12345698765432');
  });

  it('refuses a wrong check, a bad shape or a wrong length', () => {
    for (const text of [
      'GB83WEST12345698765432',
      'GB82WEST1234569876543',
      '82GBWEST12345698765432',
      'GB82-WEST-12345698765432!',
      '',
    ])
      expect(normalizeIban(text), text).toBeNull();
  });

  it('masks all but the last four characters', () => {
    expect(maskIban('JO94CBJO0010000000000131000302')).toBe('•••• 0302');
  });
});

describe('parsePaymentSettingsInput', () => {
  it('takes cash on delivery and bank transfer details', () => {
    expect(
      parsePaymentSettingsInput({
        codEnabled: true,
        bankTransfer: {
          enabled: true,
          bankName: ' Arab Bank ',
          accountHolder: 'Urban Threads LLC',
          iban: 'GB82 WEST 1234 5698 7654 32',
          cliqAlias: 'urbanthreads',
          cancelAfterDays: 3,
        },
      }),
    ).toMatchObject({
      codEnabled: true,
      bankTransfer: {
        bankName: 'Arab Bank',
        iban: 'GB82WEST12345698765432',
        cliqAlias: 'URBANTHREADS',
      },
    });
  });

  it('names the field it refuses', () => {
    const refused = (input: unknown) => {
      try {
        parsePaymentSettingsInput(input);
      } catch (error) {
        return (error as { field?: string }).field;
      }
      return 'accepted';
    };
    expect(refused({ bankTransfer: { iban: 'GB83WEST12345698765432' } })).toBe('bankTransfer.iban');
    expect(refused({ bankTransfer: { cancelAfterDays: 0 } })).toBe('bankTransfer.cancelAfterDays');
    expect(refused({ bankTransfer: { cliqAlias: 'has space' } })).toBe('bankTransfer.cliqAlias');
  });
});

describe('parseCheckoutSettingsInput', () => {
  it('takes the screen’s choices and refuses others', () => {
    expect(
      parseCheckoutSettingsInput({
        customerAccounts: 'optional',
        contactMethod: 'phone',
        companyField: 'hidden',
        postalCodeField: 'optional',
        orderNotes: true,
        codConfirmation: true,
        codConfirmationHours: 24,
      }),
    ).toMatchObject({ customerAccounts: 'optional', codConfirmationHours: 24 });
    expect(() => parseCheckoutSettingsInput({ customerAccounts: 'sometimes' })).toThrow();
    expect(() => parseCheckoutSettingsInput({ codConfirmationHours: 0 })).toThrow();
  });
});
