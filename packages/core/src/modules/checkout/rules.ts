/**
 * Pure rules of the checkout settings (P4-03b, screens 40 and 41): the built-in payment
 * methods (cash on delivery and bank transfer, ADR-0027 and the architecture's payments
 * section), an IBAN as typed and checked, and how shoppers check out.
 * @module checkout
 */
import { z } from 'zod';
import { parseServiceInput } from '../../errors.ts';
import { convertEasternDigits } from '../stores/money.ts';
import { CheckoutError } from './errors.ts';

/** How shoppers relate to accounts at checkout (screen 41). */
export const CUSTOMER_ACCOUNT_MODES = ['guest', 'optional', 'required'] as const;
export type CustomerAccountMode = (typeof CUSTOMER_ACCOUNT_MODES)[number];

/** What shoppers check out with (screen 41). */
export const CONTACT_METHODS = ['phoneOrEmail', 'phone', 'email'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];

/** Whether an address field is asked (screen 41). */
export const FIELD_REQUIREMENTS = ['hidden', 'optional', 'required'] as const;
export type FieldRequirement = (typeof FIELD_REQUIREMENTS)[number];

/** An IBAN: country, check digits, then up to 30 letters and digits (ISO 13616). */
const IBAN_SHAPE = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u;

/**
 * Reads an IBAN as typed: spaces dropped, upper case, Arabic digits Western; checked with
 * ISO 13616's mod-97, which catches nearly every typo.
 *
 * @param text - The IBAN as typed.
 * @returns The IBAN, or `null` when it is not a valid one.
 * @see convertEasternDigits - Arabic digits.
 */
export function normalizeIban(text: string): string | null {
  const iban = convertEasternDigits(text).replace(/\s+/gu, '').toUpperCase();
  if (!IBAN_SHAPE.test(iban)) return null;
  // Move the first four characters to the end, letters to 10–35, and take mod 97 by parts.
  let remainder = 0;
  for (const char of `${iban.slice(4)}${iban.slice(0, 4)}`) {
    const value = Number.parseInt(char, 36);
    remainder = (value > 9 ? remainder * 100 + value : remainder * 10 + value) % 97;
  }
  return remainder === 1 ? iban : null;
}

/**
 * Masks an IBAN for display: its last four characters.
 *
 * @param iban - The IBAN.
 * @returns E.g. `•••• 0302`.
 */
export function maskIban(iban: string): string {
  return `•••• ${iban.slice(-4)}`;
}

/** Days a bank transfer order waits for the money before it is cancelled. */
export const BANK_TRANSFER_CANCEL_DAYS = { min: 1, max: 30, default: 3 } as const;

/** A CliQ alias (Jordan's instant payments): letters, digits, dots, dashes, underscores. */
const CLIQ_ALIAS = /^[A-Za-z0-9._-]{2,30}$/u;

/** The payment settings as saved; every part optional, the rest kept. */
const PAYMENT_SETTINGS_INPUT = z.strictObject({
  codEnabled: z.boolean().optional(),
  bankTransfer: z
    .strictObject({
      enabled: z.boolean().optional(),
      bankName: z.string().trim().min(1).max(100).nullable().optional(),
      accountHolder: z.string().trim().min(1).max(100).nullable().optional(),
      /** Written only: never read back whole. */
      iban: z
        .string()
        .transform((value, context) => {
          const iban = normalizeIban(value);
          if (iban === null) {
            context.addIssue({ code: 'custom', message: 'invalid IBAN' });
            // eslint-disable-next-line @typescript-eslint/no-unsafe-never -- zod's documented way to end a failed transform.
            return z.NEVER;
          }
          return iban;
        })
        .nullable()
        .optional(),
      cliqAlias: z
        .string()
        .trim()
        .regex(CLIQ_ALIAS)
        .transform((value) => value.toUpperCase())
        .nullable()
        .optional(),
      cancelAfterDays: z
        .int()
        .min(BANK_TRANSFER_CANCEL_DAYS.min)
        .max(BANK_TRANSFER_CANCEL_DAYS.max)
        .optional(),
    })
    .optional(),
});

/** The payment settings a save takes. */
export type PaymentSettingsInput = z.input<typeof PAYMENT_SETTINGS_INPUT>;

/**
 * Checks a payment settings save.
 *
 * @param input - The save.
 * @returns It, with the IBAN normalized and the alias in capitals.
 * @throws CheckoutError `VALIDATION` naming the field (`bankTransfer.iban`…).
 */
export function parsePaymentSettingsInput(input: unknown): z.output<typeof PAYMENT_SETTINGS_INPUT> {
  return parseServiceInput(
    PAYMENT_SETTINGS_INPUT,
    input,
    (field) => new CheckoutError('VALIDATION', field),
  );
}

/** Hours a cash-on-delivery order may wait for its WhatsApp confirmation. */
export const COD_CONFIRMATION_HOURS = { min: 1, max: 72, default: 24 } as const;

/** The checkout settings as saved; every part optional, the rest kept. */
const CHECKOUT_SETTINGS_INPUT = z.strictObject({
  customerAccounts: z.enum(CUSTOMER_ACCOUNT_MODES).optional(),
  contactMethod: z.enum(CONTACT_METHODS).optional(),
  companyField: z.enum(FIELD_REQUIREMENTS).optional(),
  postalCodeField: z.enum(FIELD_REQUIREMENTS).optional(),
  orderNotes: z.boolean().optional(),
  codConfirmation: z.boolean().optional(),
  codConfirmationHours: z
    .int()
    .min(COD_CONFIRMATION_HOURS.min)
    .max(COD_CONFIRMATION_HOURS.max)
    .optional(),
});

/** The checkout settings a save takes. */
export type CheckoutSettingsInput = z.input<typeof CHECKOUT_SETTINGS_INPUT>;

/**
 * Checks a checkout settings save.
 *
 * @param input - The save.
 * @returns It.
 * @throws CheckoutError `VALIDATION` naming the field.
 */
export function parseCheckoutSettingsInput(
  input: unknown,
): z.output<typeof CHECKOUT_SETTINGS_INPUT> {
  return parseServiceInput(
    CHECKOUT_SETTINGS_INPUT,
    input,
    (field) => new CheckoutError('VALIDATION', field),
  );
}
