/**
 * Pure rules of the notifications (P4-02b): the channels and purposes, phone numbers as
 * typed turned into E.164, and recipients masked for the log and hashed for the limits.
 * @module notifications
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { convertEasternDigits } from '../stores/money.ts';

/** The channels a notification can go through, in no particular order. */
export const NOTIFICATION_CHANNEL_NAMES = ['whatsapp', 'sms', 'email'] as const;
export type NotificationChannelName = (typeof NOTIFICATION_CHANNEL_NAMES)[number];

/** Why a notification is sent; each later task adds its own (order updates, abandoned carts). */
export const NOTIFICATION_PURPOSES = [
  'codConfirmation',
  'customerSignIn',
  // The store's messages (P4-09).
  'orderConfirmation',
  'shippingUpdate',
  'orderCancelled',
  'orderRefunded',
  'newOrder',
  'lowStock',
  // The monthly order limit before verification (P5-03).
  'orderLimit',
  // A dispute at a payment app (P5-07).
  'disputeOpened',
  // The cart reminder (P4-10).
  'abandonedCheckout',
] as const;
export type NotificationPurpose = (typeof NOTIFICATION_PURPOSES)[number];

/** E.164: a plus, a country code that does not start with 0, 8 to 15 digits in all. */
const E164_NUMBER = /^\+[1-9]\d{7,14}$/u;

/**
 * Reads an international phone number as typed: spaces, dashes, dots and brackets are
 * dropped, Arabic digits become Western, and a leading `00` becomes `+`. Local formats (a
 * leading 0) need the country and are refused here.
 *
 * @param text - The number as typed.
 * @returns The E.164 number, or `null` when it is not one.
 * @see convertEasternDigits - Arabic digits.
 */
export function normalizePhoneNumber(text: string): string | null {
  const compact = convertEasternDigits(text).replace(/[\s\-.()\u00a0]/gu, '');
  const international = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
  return E164_NUMBER.test(international) ? international : null;
}

/**
 * Masks a phone number for the log: its country code (up to 3 digits) and last 4 digits.
 *
 * @param phone - An E.164 number.
 * @returns E.g. `+962•••••4567`.
 */
export function maskPhoneNumber(phone: string): string {
  return `${phone.slice(0, 4)}•••••${phone.slice(-4)}`;
}

/**
 * Masks an email address for the log: the first letter and the domain.
 *
 * @param email - The address.
 * @returns E.g. `r•••@example.com`.
 */
export function maskEmailAddress(email: string): string {
  const at = email.lastIndexOf('@');
  return at > 0 ? `${email.slice(0, 1)}•••${email.slice(at)}` : '•••';
}

/**
 * Hashes a recipient for counting sends without keeping the address: the same address, in
 * any letter case, gives the same hash.
 *
 * @param recipient - An E.164 number or an email address.
 * @returns 64 hexadecimal characters.
 */
export function hashNotificationRecipient(recipient: string): string {
  return createHash('sha256').update(recipient.trim().toLowerCase()).digest('hex');
}

/**
 * Makes a one-time code: 6 random digits (an order's cash-on-delivery code, a shopper's
 * sign-in code).
 *
 * @returns The code, sent to the shopper and never kept.
 */
export function createConfirmationCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Keeps a code as an HMAC bound to what it is for (an order, a shopper's contact), under the
 * server's key.
 *
 * @param key - The server's code key.
 * @param subject - What the code is for (an order's id, a sign-in's contact).
 * @param code - The code (Arabic digits accepted).
 * @returns The HMAC in hex.
 */
export function hashConfirmationCode(key: Buffer, subject: string, code: string): string {
  return createHmac('sha256', key)
    .update(`${subject}:${convertEasternDigits(code.trim())}`)
    .digest('hex');
}

/**
 * Tells, in constant time, whether a typed code is the one kept.
 *
 * @param key - The server's code key.
 * @param subject - What the code is for (an order's id, a sign-in's contact).
 * @param code - The typed code.
 * @param hash - The kept HMAC.
 * @returns Whether they match.
 */
export function isConfirmationCodeMatch(
  key: Buffer,
  subject: string,
  code: string,
  hash: string,
): boolean {
  const typed = Buffer.from(hashConfirmationCode(key, subject, code), 'hex');
  const kept = Buffer.from(hash, 'hex');
  return typed.length === kept.length && timingSafeEqual(typed, kept);
}
