/**
 * The checkout module's settings (P4-03b): the built-in payment methods (screen 40) and how
 * shoppers check out (screen 41). Read by those who may view the store's settings, changed by
 * those who may edit them. The IBAN is sealed by the field cipher for its store and never read
 * back whole here; the checkout opens it for a shopper's order (P4-05).
 * @module checkout
 */
import { runInTenantContext, type DatabaseClient, type TenantTransaction } from '@zkzok/db';
import type { FieldCipher } from '../../field-cipher.ts';
import { resolveStoreAreaScope, type RequiredAccess } from '../permissions/index.ts';
import { CheckoutError } from './errors.ts';
import {
  maskIban,
  parseCheckoutSettingsInput,
  parsePaymentSettingsInput,
  type CheckoutSettingsInput,
  type ContactMethod,
  type CustomerAccountMode,
  type FieldRequirement,
  type PaymentSettingsInput,
} from './rules.ts';
import { storeCheckoutSettings, storePaymentSettings } from './schema.ts';

/** The payment settings as screen 40 shows them. */
export interface PaymentSettings {
  readonly codEnabled: boolean;
  readonly bankTransfer: {
    readonly enabled: boolean;
    readonly bankName: string | null;
    readonly accountHolder: string | null;
    /** `•••• 0302`, or `null` without an IBAN. */
    readonly ibanMasked: string | null;
    readonly cliqAlias: string | null;
    readonly cancelAfterDays: number;
  };
}

/** The checkout settings as screen 41 shows them. */
export interface CheckoutSettings {
  readonly customerAccounts: CustomerAccountMode;
  readonly contactMethod: ContactMethod;
  readonly companyField: FieldRequirement;
  readonly postalCodeField: FieldRequirement;
  readonly orderNotes: boolean;
  readonly codConfirmation: boolean;
  readonly codConfirmationHours: number;
}

/** What saving payment settings needs: the database and the field cipher. */
export interface PaymentSettingsDependencies {
  readonly database: DatabaseClient;
  readonly cipher: FieldCipher;
}

/**
 * Checks the person's access to the store's settings.
 *
 * @param client - The database client.
 * @param userId - The person.
 * @param storeId - The store.
 * @param required - View to read, edit to change.
 * @returns The store's tenant context.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`.
 * @see resolveStoreAreaScope - the access check.
 */
export async function requireCheckoutSettingsAccess(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  required: RequiredAccess,
): Promise<Exclude<Awaited<ReturnType<typeof resolveStoreAreaScope>>, string>> {
  const scope = await resolveStoreAreaScope(client, userId, storeId, 'settings', required);
  if (typeof scope === 'string') throw new CheckoutError(scope);
  return scope;
}

/** The IBAN's sealing context: the store and the field. */
const IBAN_CONTEXT = 'bank-transfer-iban';

type PaymentRow = typeof storePaymentSettings.$inferSelect;

/** The payment settings of a store that never saved them. */
const PAYMENT_DEFAULTS = {
  codEnabled: false,
  bankTransferEnabled: false,
  bankName: null,
  accountHolder: null,
  ibanSealed: null,
  ibanLast4: null,
  cliqAlias: null,
  bankTransferCancelDays: 3,
} satisfies Partial<PaymentRow>;

/**
 * Describes a payment settings row (or the defaults) for screen 40.
 *
 * @param row - The row, if saved.
 * @returns The settings, the IBAN masked.
 */
function describePaymentSettings(row: Partial<PaymentRow> | undefined): PaymentSettings {
  const values = { ...PAYMENT_DEFAULTS, ...row };
  return {
    codEnabled: values.codEnabled,
    bankTransfer: {
      enabled: values.bankTransferEnabled,
      bankName: values.bankName,
      accountHolder: values.accountHolder,
      ibanMasked: values.ibanLast4 ? maskIban(values.ibanLast4) : null,
      cliqAlias: values.cliqAlias,
      cancelAfterDays: values.bankTransferCancelDays,
    },
  };
}

/**
 * Reads the store's payment settings row, in its transaction.
 *
 * @param tx - The store's transaction.
 * @returns The row, if saved.
 */
async function readPaymentRow(tx: TenantTransaction): Promise<PaymentRow | undefined> {
  const [row] = await tx.select().from(storePaymentSettings);
  return row;
}

/**
 * Reads the store's payment settings (screen 40).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The settings; the defaults until a save.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStorePaymentSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<PaymentSettings> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'view');
  return describePaymentSettings(await runInTenantContext(client, scope.context, readPaymentRow));
}

/**
 * Saves the store's payment settings: what the save leaves out stays. A new IBAN is sealed
 * for this store; `null` removes it. Bank transfer stays on only with a bank, a holder, and an
 * IBAN or a CliQ alias.
 *
 * @param deps - The database and the field cipher.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The settings, the IBAN masked.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` (`bankTransfer.iban`,
 *   `bankTransfer.bankName`, `bankTransfer.accountHolder`…).
 */
export async function saveStorePaymentSettings(
  deps: PaymentSettingsDependencies,
  userId: string,
  storeId: string,
  input: PaymentSettingsInput,
): Promise<PaymentSettings> {
  const scope = await requireCheckoutSettingsAccess(deps.database, userId, storeId, 'edit');
  const parsed = parsePaymentSettingsInput(input);
  const bank = parsed.bankTransfer ?? {};
  const ibanSealed =
    typeof bank.iban === 'string'
      ? await deps.cipher.encrypt(bank.iban, `${storeId}:${IBAN_CONTEXT}`)
      : bank.iban;
  return runInTenantContext(deps.database, scope.context, async (tx) => {
    const current = { ...PAYMENT_DEFAULTS, ...(await readPaymentRow(tx)) };
    const values = {
      codEnabled: parsed.codEnabled ?? current.codEnabled,
      bankTransferEnabled: bank.enabled ?? current.bankTransferEnabled,
      bankName: bank.bankName === undefined ? current.bankName : bank.bankName,
      accountHolder: bank.accountHolder === undefined ? current.accountHolder : bank.accountHolder,
      ibanSealed: ibanSealed === undefined ? current.ibanSealed : ibanSealed,
      ibanLast4:
        bank.iban === undefined
          ? current.ibanLast4
          : bank.iban === null
            ? null
            : bank.iban.slice(-4),
      cliqAlias: bank.cliqAlias === undefined ? current.cliqAlias : bank.cliqAlias,
      bankTransferCancelDays: bank.cancelAfterDays ?? current.bankTransferCancelDays,
      updatedAt: new Date(),
      updatedBy: userId,
    };
    if (values.bankTransferEnabled) {
      if (!values.bankName) throw new CheckoutError('VALIDATION', 'bankTransfer.bankName');
      if (!values.accountHolder)
        throw new CheckoutError('VALIDATION', 'bankTransfer.accountHolder');
      if (!values.ibanSealed && !values.cliqAlias) {
        throw new CheckoutError('VALIDATION', 'bankTransfer.iban');
      }
    }
    await tx
      .insert(storePaymentSettings)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storePaymentSettings.storeId, set: values });
    return describePaymentSettings(values);
  });
}

type CheckoutRow = typeof storeCheckoutSettings.$inferSelect;

/** The checkout settings of a store that never saved them (screen 41's defaults). */
const CHECKOUT_DEFAULTS: CheckoutSettings = {
  customerAccounts: 'optional',
  contactMethod: 'phoneOrEmail',
  companyField: 'hidden',
  postalCodeField: 'optional',
  orderNotes: true,
  codConfirmation: true,
  codConfirmationHours: 24,
};

/**
 * Describes a checkout settings row (or the defaults).
 *
 * @param row - The row, if saved.
 * @returns The settings.
 */
function describeCheckoutSettings(row: CheckoutRow | undefined): CheckoutSettings {
  if (!row) return CHECKOUT_DEFAULTS;
  return {
    customerAccounts: row.customerAccounts,
    contactMethod: row.contactMethod,
    companyField: row.companyField,
    postalCodeField: row.postalCodeField,
    orderNotes: row.orderNotes,
    codConfirmation: row.codConfirmation,
    codConfirmationHours: row.codConfirmationHours,
  };
}

/**
 * Reads the store's checkout settings (screen 41).
 *
 * @param client - The database client.
 * @param userId - Who asks (needs settings: view).
 * @param storeId - The store.
 * @returns The settings; the defaults until a save.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`.
 */
export async function readStoreCheckoutSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
): Promise<CheckoutSettings> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'view');
  const [row] = await runInTenantContext(client, scope.context, (tx) =>
    tx.select().from(storeCheckoutSettings),
  );
  return describeCheckoutSettings(row);
}

/**
 * Reads how shoppers check out, for the store's own cart and checkout (P4-04, P4-05): no
 * person, the store's context, so only the checkout's server calls it.
 *
 * @param client - The database client.
 * @param storeId - The store.
 * @returns The settings; the defaults until a save.
 * @see readStoreCheckoutSettings - the admin's read.
 */
export async function readShopperCheckoutSettings(
  client: DatabaseClient,
  storeId: string,
): Promise<CheckoutSettings> {
  const [row] = await runInTenantContext(client, { storeId }, (tx) =>
    tx.select().from(storeCheckoutSettings),
  );
  return describeCheckoutSettings(row);
}

/** The store's payment methods as its checkout uses them (P4-05). */
export interface ShopperPaymentSettings extends PaymentSettings {
  /** The whole IBAN, only when asked for (a bank-transfer order's page); else `null`. */
  readonly iban: string | null;
}

/**
 * Reads the store's payment methods for its own checkout (P4-05): no person, the store's
 * context. The IBAN is opened only when asked, for the page of an order paid by transfer.
 *
 * @param deps - The database and the field cipher.
 * @param storeId - The store.
 * @param revealIban - Whether to open the IBAN.
 * @returns The methods, with the whole IBAN when asked.
 * @see readStorePaymentSettings - the admin's read, masked.
 */
export async function readShopperPaymentSettings(
  deps: PaymentSettingsDependencies,
  storeId: string,
  revealIban = false,
): Promise<ShopperPaymentSettings> {
  const row = await runInTenantContext(deps.database, { storeId }, readPaymentRow);
  const iban =
    revealIban && row?.ibanSealed
      ? await deps.cipher.decrypt(row.ibanSealed, `${storeId}:${IBAN_CONTEXT}`)
      : null;
  return { ...describePaymentSettings(row), iban };
}

/**
 * Saves the store's checkout settings: what the save leaves out stays.
 *
 * @param client - The database client.
 * @param userId - Who saves (needs settings: edit).
 * @param storeId - The store.
 * @param input - What changes.
 * @returns The settings.
 * @throws CheckoutError `NOT_FOUND`, `FORBIDDEN`, `ARCHIVED`, `VALIDATION` naming the field.
 */
export async function saveStoreCheckoutSettings(
  client: DatabaseClient,
  userId: string,
  storeId: string,
  input: CheckoutSettingsInput,
): Promise<CheckoutSettings> {
  const scope = await requireCheckoutSettingsAccess(client, userId, storeId, 'edit');
  const parsed = parseCheckoutSettingsInput(input);
  return runInTenantContext(client, scope.context, async (tx) => {
    const [row] = await tx.select().from(storeCheckoutSettings);
    const values = {
      ...describeCheckoutSettings(row),
      ...Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)),
      updatedAt: new Date(),
      updatedBy: userId,
    };
    const [saved] = await tx
      .insert(storeCheckoutSettings)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storeCheckoutSettings.storeId, set: values })
      .returning();
    return describeCheckoutSettings(saved);
  });
}
