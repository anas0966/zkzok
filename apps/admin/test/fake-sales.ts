// The store's payment and checkout settings in memory for the admin's jsdom tests (P4-03b):
// saves merge as the API does, an IBAN is checked the way the platform checks it, and only
// its mask is ever answered.
import { normalizeIban } from '@zkzok/core/checkout/rules';
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** The fake store's settings. */
export const fakeSales = {
  payments: {
    codEnabled: false,
    bankTransfer: {
      enabled: false,
      bankName: null as string | null,
      accountHolder: null as string | null,
      ibanMasked: null as string | null,
      cliqAlias: null as string | null,
      cancelAfterDays: 3,
    },
  },
  checkout: {
    customerAccounts: 'optional',
    contactMethod: 'phoneOrEmail',
    companyField: 'hidden',
    postalCodeField: 'optional',
    orderNotes: true,
    codConfirmation: true,
    codConfirmationHours: 24,
  } as Record<string, unknown>,
  /** The saves the API received, in order. */
  saves: [] as Record<string, unknown>[],
};

/**
 * Puts the settings back to a store that never saved them.
 */
export function resetFakeSales(): void {
  fakeSales.payments = {
    codEnabled: false,
    bankTransfer: {
      enabled: false,
      bankName: null,
      accountHolder: null,
      ibanMasked: null,
      cliqAlias: null,
      cancelAfterDays: 3,
    },
  };
  fakeSales.checkout = {
    customerAccounts: 'optional',
    contactMethod: 'phoneOrEmail',
    companyField: 'hidden',
    postalCodeField: 'optional',
    orderNotes: true,
    codConfirmation: true,
    codConfirmationHours: 24,
  };
  fakeSales.saves = [];
}

/**
 * Saves the fake payment settings as the API does, or refuses the field it would refuse.
 *
 * @param input - The save's input.
 * @returns The response.
 */
function saveFakePayments(input: Record<string, unknown>): Response {
  fakeSales.saves.push(input);
  const bank = (input['bankTransfer'] ?? {}) as Record<string, unknown>;
  const next = { ...fakeSales.payments.bankTransfer };
  if (typeof bank['iban'] === 'string') {
    const iban = normalizeIban(bank['iban']);
    if (!iban) return buildGraphqlRefusal('VALIDATION', 'bankTransfer.iban');
    next.ibanMasked = `•••• ${iban.slice(-4)}`;
  }
  for (const field of [
    'enabled',
    'bankName',
    'accountHolder',
    'cliqAlias',
    'cancelAfterDays',
  ] as const) {
    if (field in bank) Object.assign(next, { [field]: bank[field] });
  }
  if (next.enabled) {
    if (!next.bankName) return buildGraphqlRefusal('VALIDATION', 'bankTransfer.bankName');
    if (!next.accountHolder) return buildGraphqlRefusal('VALIDATION', 'bankTransfer.accountHolder');
    if (!next.ibanMasked && !next.cliqAlias)
      return buildGraphqlRefusal('VALIDATION', 'bankTransfer.iban');
  }
  fakeSales.payments = {
    codEnabled:
      typeof input['codEnabled'] === 'boolean'
        ? input['codEnabled']
        : fakeSales.payments.codEnabled,
    bankTransfer: next,
  };
  return buildGraphqlReply({ saveStorePaymentSettings: fakeSales.payments });
}

/**
 * Answers the sales settings operations against the fake settings.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerSalesGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  if (query.includes('query StorePaymentSettings'))
    return buildGraphqlReply({ storePaymentSettings: fakeSales.payments });
  if (query.includes('mutation SaveStorePaymentSettings'))
    return saveFakePayments(variables['input'] as Record<string, unknown>);
  if (query.includes('query StoreCheckoutSettings'))
    return buildGraphqlReply({ storeCheckoutSettings: fakeSales.checkout });
  if (query.includes('mutation SaveStoreCheckoutSettings')) {
    fakeSales.saves.push(variables['input'] as Record<string, unknown>);
    fakeSales.checkout = {
      ...fakeSales.checkout,
      ...(variables['input'] as Record<string, unknown>),
    };
    return buildGraphqlReply({ saveStoreCheckoutSettings: fakeSales.checkout });
  }
  return null;
}
