/**
 * Customers' rules (P4-08): a customer's details and an address checked the same way from the
 * admin, the shopper's account and the checkout (which adds its markets and settings), with the
 * phone in E.164 as the store's key for a customer (the owner's decision).
 * @module customers
 */
import { normalizePhoneNumber } from '../notifications/rules.ts';
import { isCountryRegion, listCountryRegions } from '../stores/regions.ts';
import { CustomerError } from './errors.ts';

/** The longest text field (names, street, city…). */
export const MAX_CUSTOMER_FIELD_LENGTH = 200;

/** The longest team note on a customer. */
export const MAX_CUSTOMER_NOTE_LENGTH = 2000;

/** The longest address label ("Home", "Office"). */
export const MAX_ADDRESS_LABEL_LENGTH = 40;

/** The most addresses a customer keeps. */
export const MAX_CUSTOMER_ADDRESSES = 20;

/** An address as a customer keeps it, and as an order ships to it. */
export interface CustomerAddress {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string | null;
  readonly address1: string;
  readonly address2: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly country: string;
  /** E.164, or `null` when none was given. */
  readonly phone: string | null;
}

/** An address as a form sends it. */
export interface CustomerAddressInput {
  readonly firstName?: string | null | undefined;
  readonly lastName?: string | null | undefined;
  readonly company?: string | null | undefined;
  readonly address1?: string | null | undefined;
  readonly address2?: string | null | undefined;
  readonly city?: string | null | undefined;
  readonly region?: string | null | undefined;
  readonly postalCode?: string | null | undefined;
  readonly country?: string | null | undefined;
  readonly phone?: string | null | undefined;
}

/** Whether a field is hidden, optional or required (the checkout's settings decide). */
export type FieldRequirement = 'hidden' | 'optional' | 'required';

/**
 * Reads an optional text: trimmed, `null` when empty, refused when too long.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @param max - The longest accepted.
 * @returns The text or `null`.
 * @throws CustomerError `VALIDATION` on the field.
 */
export function readOptionalCustomerText(
  value: string | null | undefined,
  field: string,
  max = MAX_CUSTOMER_FIELD_LENGTH,
): string | null {
  const text = (value ?? '').trim();
  if (text.length > max) throw new CustomerError('VALIDATION', field);
  return text === '' ? null : text;
}

/**
 * Reads a required text.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @returns The text.
 * @throws CustomerError `VALIDATION` on the field when empty or too long.
 */
function readRequiredCustomerText(value: string | null | undefined, field: string): string {
  const text = readOptionalCustomerText(value, field);
  if (text === null) throw new CustomerError('VALIDATION', field);
  return text;
}

/**
 * Reads a field a setting shows, hides or requires.
 *
 * @param value - The text.
 * @param field - The field to name.
 * @param requirement - Hidden, optional or required.
 * @returns The text, or `null` when hidden or empty.
 * @throws CustomerError `VALIDATION` when required and empty, or too long.
 */
function readRequirementField(
  value: string | null | undefined,
  field: string,
  requirement: FieldRequirement,
): string | null {
  if (requirement === 'hidden') return null;
  return requirement === 'required'
    ? readRequiredCustomerText(value, field)
    : readOptionalCustomerText(value, field);
}

/**
 * Reads a phone number in E.164 (Arabic digits accepted).
 *
 * @param value - The number typed.
 * @returns The number, or `null` when empty.
 * @throws CustomerError `VALIDATION` (`phone`) for one that is not a number.
 */
export function parseCustomerPhone(value: string | null | undefined): string | null {
  if ((value ?? '').trim() === '') return null;
  const phone = normalizePhoneNumber(value ?? '');
  if (!phone) throw new CustomerError('VALIDATION', 'phone');
  return phone;
}

/**
 * Reads an email address, lowercased.
 *
 * @param value - The address typed.
 * @returns The address, or `null` when empty.
 * @throws CustomerError `VALIDATION` (`email`) for one that is not an address.
 */
export function parseCustomerEmail(value: string | null | undefined): string | null {
  const email = readOptionalCustomerText(value, 'email')?.toLowerCase() ?? null;
  if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new CustomerError('VALIDATION', 'email');
  }
  return email;
}

/**
 * Checks and normalizes an address: the names, street and city given, a country code with a
 * governorate where the country has them (none where it has not), and the company and postal
 * code as the settings ask (optional by default).
 *
 * @param input - The form's address.
 * @param fields - Whether the company and postal code are hidden, optional or required.
 * @param fields.company - The company field.
 * @param fields.postalCode - The postal code field.
 * @returns The address.
 * @throws CustomerError `VALIDATION` naming the field.
 */
export function parseCustomerAddress(
  input: CustomerAddressInput,
  fields: { readonly company?: FieldRequirement; readonly postalCode?: FieldRequirement } = {},
): CustomerAddress {
  const country = (input.country ?? '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/u.test(country)) throw new CustomerError('VALIDATION', 'country');
  const region = readOptionalCustomerText(input.region, 'region')?.toUpperCase() ?? null;
  const hasRegions = listCountryRegions(country).length > 0;
  if (hasRegions ? region === null || !isCountryRegion(country, region) : region !== null) {
    throw new CustomerError('VALIDATION', 'region');
  }
  return {
    firstName: readRequiredCustomerText(input.firstName, 'firstName'),
    lastName: readRequiredCustomerText(input.lastName, 'lastName'),
    company: readRequirementField(input.company, 'company', fields.company ?? 'optional'),
    address1: readRequiredCustomerText(input.address1, 'address1'),
    address2: readOptionalCustomerText(input.address2, 'address2'),
    city: readRequiredCustomerText(input.city, 'city'),
    region,
    postalCode: readRequirementField(
      input.postalCode,
      'postalCode',
      fields.postalCode ?? 'optional',
    ),
    country,
    phone: parseCustomerPhone(input.phone),
  };
}

/** A customer's details as a form sends them. */
export interface CustomerDetailsInput {
  readonly firstName?: string | null | undefined;
  readonly lastName?: string | null | undefined;
  readonly phone?: string | null | undefined;
  readonly email?: string | null | undefined;
  readonly marketingConsent?: boolean | null | undefined;
  readonly locale?: string | null | undefined;
}

/** A customer's details, checked. */
export interface CustomerDetails {
  readonly firstName: string;
  readonly lastName: string;
  /** None only for one with an email (signed in by email, P4-08c). */
  readonly phone: string | null;
  readonly email: string | null;
  readonly marketingConsent: boolean;
  readonly locale: 'ar' | 'en' | null;
}

/**
 * Checks a customer's details: a name, a phone (the store's key for them) or at least an email,
 * consent to marketing and a language.
 *
 * @param input - The form's details.
 * @returns The details.
 * @throws CustomerError `VALIDATION` naming the field.
 */
export function parseCustomerDetails(input: CustomerDetailsInput): CustomerDetails {
  const phone = parseCustomerPhone(input.phone);
  const email = parseCustomerEmail(input.email);
  if (phone === null && email === null) throw new CustomerError('VALIDATION', 'phone');
  const locale = input.locale ?? null;
  if (locale !== null && locale !== 'ar' && locale !== 'en') {
    throw new CustomerError('VALIDATION', 'locale');
  }
  return {
    firstName: readRequiredCustomerText(input.firstName, 'firstName'),
    lastName: readOptionalCustomerText(input.lastName, 'lastName') ?? '',
    phone,
    email,
    marketingConsent: input.marketingConsent === true,
    locale,
  };
}

/**
 * Tells whether two addresses are the same place (names and case aside), so an order's address
 * already kept is not added again.
 *
 * @param a - One address.
 * @param b - The other.
 * @returns Whether they are the same.
 */
export function isSameCustomerAddress(a: CustomerAddress, b: CustomerAddress): boolean {
  const normalizeAddressText = (value: string | null) => (value ?? '').trim().toLowerCase();
  return (
    normalizeAddressText(a.address1) === normalizeAddressText(b.address1) &&
    normalizeAddressText(a.address2) === normalizeAddressText(b.address2) &&
    normalizeAddressText(a.city) === normalizeAddressText(b.city) &&
    a.region === b.region &&
    a.country === b.country
  );
}
