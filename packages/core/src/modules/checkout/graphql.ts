/**
 * The checkout settings in the admin's GraphQL schema (P4-03b): screen 40's payment methods
 * and screen 41's checkout options, read with settings: view, saved with settings: edit and
 * recorded in the activity log (never the IBAN).
 * @module checkout
 */
import {
  builder,
  requireStoreArea,
  requireViewer,
  rethrowAsGraphqlError,
} from '../../graphql/builder.ts';
import { runStoreAudited } from '../stores/index.ts';
import { CONTACT_METHODS, CUSTOMER_ACCOUNT_MODES, FIELD_REQUIREMENTS } from './rules.ts';
import {
  readStoreCheckoutSettings,
  readStorePaymentSettings,
  saveStoreCheckoutSettings,
  saveStorePaymentSettings,
  type CheckoutSettings,
  type PaymentSettings,
} from './settings.ts';

const CustomerAccountModeEnum = builder.enumType('CustomerAccountMode', {
  description: 'Guest checkout only, accounts optional, or accounts required (screen 41).',
  values: CUSTOMER_ACCOUNT_MODES,
});

const ContactMethodEnum = builder.enumType('ContactMethod', {
  description: 'What shoppers check out with (screen 41).',
  values: CONTACT_METHODS,
});

const FieldRequirementEnum = builder.enumType('FieldRequirement', {
  description: 'Whether an address field is hidden, optional or required (screen 41).',
  values: FIELD_REQUIREMENTS,
});

const BankTransferType = builder
  .objectRef<PaymentSettings['bankTransfer']>('BankTransferSettings')
  .implement({
    description: 'Bank transfer: where shoppers send the money (screen 40).',
    fields: (t) => ({
      enabled: t.exposeBoolean('enabled'),
      bankName: t.exposeString('bankName', { nullable: true }),
      accountHolder: t.exposeString('accountHolder', { nullable: true }),
      ibanMasked: t.exposeString('ibanMasked', {
        nullable: true,
        description: 'The IBAN’s last four characters (`•••• 0302`); it is never read back whole.',
      }),
      cliqAlias: t.exposeString('cliqAlias', { nullable: true }),
      cancelAfterDays: t.exposeInt('cancelAfterDays', {
        description: 'Days an order waits for the transfer before it is cancelled.',
      }),
    }),
  });

const PaymentSettingsType = builder.objectRef<PaymentSettings>('PaymentSettings').implement({
  description: 'The store’s built-in payment methods (screen 40).',
  fields: (t) => ({
    codEnabled: t.exposeBoolean('codEnabled', {
      description: 'Cash on delivery; its fee and countries are set per shipping zone.',
    }),
    bankTransfer: t.field({ type: BankTransferType, resolve: (settings) => settings.bankTransfer }),
  }),
});

const CheckoutSettingsType = builder.objectRef<CheckoutSettings>('CheckoutSettings').implement({
  description: 'How shoppers check out (screen 41).',
  fields: (t) => ({
    customerAccounts: t.field({
      type: CustomerAccountModeEnum,
      resolve: (settings) => settings.customerAccounts,
    }),
    contactMethod: t.field({
      type: ContactMethodEnum,
      resolve: (settings) => settings.contactMethod,
    }),
    companyField: t.field({
      type: FieldRequirementEnum,
      resolve: (settings) => settings.companyField,
    }),
    postalCodeField: t.field({
      type: FieldRequirementEnum,
      resolve: (settings) => settings.postalCodeField,
    }),
    orderNotes: t.exposeBoolean('orderNotes'),
    codConfirmation: t.exposeBoolean('codConfirmation', {
      description: 'Cash-on-delivery orders are confirmed on WhatsApp.',
    }),
    codConfirmationHours: t.exposeInt('codConfirmationHours', {
      description: 'Hours an unconfirmed cash-on-delivery order waits before it is cancelled.',
    }),
  }),
});

const BankTransferInput = builder.inputType('BankTransferSettingsInput', {
  description: 'What changes; a missing field stays, `null` clears a text one.',
  fields: (t) => ({
    enabled: t.boolean(),
    bankName: t.string(),
    accountHolder: t.string(),
    iban: t.string({ description: 'Written only; `null` removes it.' }),
    cliqAlias: t.string(),
    cancelAfterDays: t.int(),
  }),
});

const PaymentSettingsInputType = builder.inputType('PaymentSettingsInput', {
  fields: (t) => ({
    codEnabled: t.boolean(),
    bankTransfer: t.field({ type: BankTransferInput }),
  }),
});

const CheckoutSettingsInputType = builder.inputType('CheckoutSettingsInput', {
  description: 'What changes; a missing field stays.',
  fields: (t) => ({
    customerAccounts: t.field({ type: CustomerAccountModeEnum }),
    contactMethod: t.field({ type: ContactMethodEnum }),
    companyField: t.field({ type: FieldRequirementEnum }),
    postalCodeField: t.field({ type: FieldRequirementEnum }),
    orderNotes: t.boolean(),
    codConfirmation: t.boolean(),
    codConfirmationHours: t.int(),
  }),
});

/**
 * Drops the fields GraphQL sent as `null` where null means nothing (toggles, numbers,
 * choices): they stay as they are.
 *
 * @param input - The input.
 * @param keys - The fields where `null` is dropped.
 * @returns The input without those nulls.
 */
function removeNullFields<T extends Record<string, unknown>>(
  input: T,
  keys: readonly (keyof T)[],
): { [K in keyof T]: K extends (typeof keys)[number] ? Exclude<T[K], null> : T[K] } {
  return Object.fromEntries(
    Object.entries(input).filter(([key, value]) => !(value === null && keys.includes(key))),
  ) as never;
}

/**
 * Adds the checkout settings queries and mutations to the schema.
 *
 * @returns Nothing.
 */
export function registerCheckoutGraphql(): void {
  const readScope = requireStoreArea('settings', 'view');
  const writeScope = requireStoreArea('settings', 'edit');
  builder.queryFields((t) => ({
    storePaymentSettings: t.field({
      type: PaymentSettingsType,
      description: 'The store’s built-in payment methods (screen 40).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStorePaymentSettings(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
    storeCheckoutSettings: t.field({
      type: CheckoutSettingsType,
      description: 'How shoppers check out (screen 41).',
      authScopes: readScope,
      args: { storeId: t.arg.id({ required: true }) },
      resolve: (_root, { storeId }, context) =>
        readStoreCheckoutSettings(
          context.database,
          requireViewer(context).viewer.userId,
          storeId,
        ).catch(rethrowAsGraphqlError),
    }),
  }));
  builder.mutationFields((t) => ({
    saveStorePaymentSettings: t.field({
      type: PaymentSettingsType,
      description: 'Saves the payment methods; refused bank details name their field.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: PaymentSettingsInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) => {
            const { bankTransfer, ...rest } = input;
            return saveStorePaymentSettings({ database, cipher: context.cipher }, userId, storeId, {
              ...removeNullFields(rest, ['codEnabled']),
              ...(bankTransfer
                ? { bankTransfer: removeNullFields(bankTransfer, ['enabled', 'cancelAfterDays']) }
                : {}),
            });
          },
          (settings) => ({
            action: 'store.paymentsChanged',
            details: {
              codEnabled: settings.codEnabled,
              bankTransferEnabled: settings.bankTransfer.enabled,
            },
          }),
        ),
    }),
    saveStoreCheckoutSettings: t.field({
      type: CheckoutSettingsType,
      description: 'Saves how shoppers check out.',
      authScopes: writeScope,
      args: {
        storeId: t.arg.id({ required: true }),
        input: t.arg({ type: CheckoutSettingsInputType, required: true }),
      },
      resolve: (_root, { storeId, input }, context) =>
        runStoreAudited(
          context,
          storeId,
          (database, userId) =>
            saveStoreCheckoutSettings(
              database,
              userId,
              storeId,
              removeNullFields(input, [
                'customerAccounts',
                'contactMethod',
                'companyField',
                'postalCodeField',
                'orderNotes',
                'codConfirmation',
                'codConfirmationHours',
              ]),
            ),
          () => ({ action: 'store.checkoutChanged' }),
        ),
    }),
  }));
}
