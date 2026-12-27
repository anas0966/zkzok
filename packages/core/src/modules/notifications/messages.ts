/**
 * The store's messages (P4-09): what each says to a shopper or the store's people, with
 * which variables, on which channels by default, and how a text the merchant wrote is
 * checked and filled. One filler serves the merchant's texts and the platform's own (whose
 * catalogs use the same `{name}` variables), so no template language reaches merchants.
 * @module notifications
 */
import type { SupportedLocale } from '@zkzok/i18n';
import { NotificationSettingsError } from './errors.ts';
import ar from './messages/ar.json' with { type: 'json' };
import en from './messages/en.json' with { type: 'json' };

/**
 * The messages a shopper receives about an order, in the settings' order (screen 47), and the
 * reminder of a checkout they left (P4-10).
 */
export const CUSTOMER_MESSAGES = [
  'orderConfirmation',
  'shippingUpdate',
  'orderCancelled',
  'orderRefunded',
  'abandonedCheckout',
] as const;
export type CustomerMessage = (typeof CUSTOMER_MESSAGES)[number];

/** The alerts the store's people receive by email. */
export const STAFF_ALERTS = ['newOrder', 'lowStock', 'orderLimit', 'disputeOpened'] as const;
export type StaffAlert = (typeof STAFF_ALERTS)[number];

/** The parts of a customer message the merchant may write, per language. */
export const MESSAGE_TEXT_FIELDS = ['subject', 'heading', 'body'] as const;
export type MessageTextField = (typeof MESSAGE_TEXT_FIELDS)[number];

/** The longest subject, heading and body. */
export const MESSAGE_TEXT_LIMITS: Readonly<Record<MessageTextField, number>> = {
  subject: 150,
  heading: 150,
  body: 2000,
};

/** The variables each customer message's texts may use. */
export const MESSAGE_VARIABLES: Readonly<Record<CustomerMessage, readonly string[]>> = {
  orderConfirmation: ['customer_name', 'order_number', 'store_name'],
  shippingUpdate: ['customer_name', 'order_number', 'store_name', 'carrier', 'tracking_number'],
  orderCancelled: ['customer_name', 'order_number', 'store_name'],
  orderRefunded: ['customer_name', 'order_number', 'store_name', 'refund_amount'],
  abandonedCheckout: ['customer_name', 'store_name'],
};

/** The channels a message goes on until the merchant changes them (the owner's decision). */
export const DEFAULT_MESSAGE_CHANNELS: Readonly<
  Record<CustomerMessage, { readonly email: boolean; readonly whatsapp: boolean }>
> = {
  orderConfirmation: { email: true, whatsapp: true },
  shippingUpdate: { email: true, whatsapp: true },
  orderCancelled: { email: true, whatsapp: false },
  orderRefunded: { email: true, whatsapp: false },
  abandonedCheckout: { email: true, whatsapp: true },
};

/** The platform's texts of the store's messages; English is the reference. */
export type MessageCatalog = typeof en;

/** The catalogs per language, checked for parity by the tests. */
export const MESSAGE_CATALOGS: Readonly<Record<SupportedLocale, MessageCatalog>> = { en, ar };

/** A merchant's texts for one language; an absent part keeps the platform's. */
export type MessageTexts = Partial<Record<MessageTextField, string>>;

/** A `{name}` variable in a text. */
const VARIABLE = /\{([a-z_]+)\}/gu;

/**
 * Checks a merchant's texts for a message in one language: within their lengths, a subject
 * and heading on one line, and only the message's variables. An empty part keeps the
 * platform's text.
 *
 * @param message - The message.
 * @param locale - The language.
 * @param texts - The texts written.
 * @returns The texts kept (empty parts left out).
 * @throws NotificationSettingsError `VALIDATION` naming the part (`ar.subject`).
 */
export function parseMessageTexts(
  message: CustomerMessage,
  locale: SupportedLocale,
  texts: MessageTexts,
): MessageTexts {
  const kept: MessageTexts = {};
  for (const field of MESSAGE_TEXT_FIELDS) {
    const text = (texts[field] ?? '').trim();
    if (text === '') continue;
    const name = `${locale}.${field}`;
    if (text.length > MESSAGE_TEXT_LIMITS[field])
      throw new NotificationSettingsError('VALIDATION', name);
    if (field !== 'body' && /[\r\n]/u.test(text))
      throw new NotificationSettingsError('VALIDATION', name);
    for (const match of text.matchAll(VARIABLE)) {
      if (!MESSAGE_VARIABLES[message].includes(match[1] ?? '')) {
        throw new NotificationSettingsError('VALIDATION', name);
      }
    }
    kept[field] = text;
  }
  return kept;
}

/**
 * Fills a text's `{name}` variables; one it has no value for stays as written.
 *
 * @param text - The text.
 * @param values - The values by variable.
 * @returns The text filled.
 */
export function renderMessageText(text: string, values: Readonly<Record<string, string>>): string {
  return text.replaceAll(VARIABLE, (whole, name: string) => values[name] ?? whole);
}

/**
 * Reads a text of a message in a language: the merchant's when written, else the platform's.
 *
 * @param key - The catalog key, e.g. `orderConfirmation.subject`.
 * @param locale - The language.
 * @param written - The merchant's text, if any.
 * @returns The text, unfilled.
 */
export function readMessageText(
  key: keyof MessageCatalog,
  locale: SupportedLocale,
  written?: string,
): string {
  return written ?? MESSAGE_CATALOGS[locale][key];
}
