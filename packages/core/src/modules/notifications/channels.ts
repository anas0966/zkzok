/**
 * The channels a notification goes through (P4-02b): one interface for WhatsApp, SMS and
 * email, the local channel that writes WhatsApp and SMS messages to Mailpit in development and
 * tests (owner's decision, P4-02 §6), and the email channel over the platform's mailer.
 * @module notifications
 */
import { randomUUID } from 'node:crypto';
import type { MailSender, Mailer } from '../mail/index.ts';
import type { NotificationChannelName, NotificationPurpose } from './rules.ts';

/** A WhatsApp template and its one parameter (a code for authentication templates). */
export interface WhatsappTemplateMessage {
  /** The approved template's name, e.g. `cod_code`. */
  readonly name: string;
  /** Its language code, e.g. `ar`. */
  readonly language: string;
  /** The code the template's body and copy button carry (15 characters at most). */
  readonly code?: string;
  /** Without a code: the body's variables in order (an order's message, P4-09). */
  readonly parameters?: readonly string[];
  /**
   * The last part of the link button's address (a store's own templates, P5-10): the page
   * after the store's address.
   */
  readonly linkSuffix?: string;
}

/** One message to one recipient, ready for any channel. */
export interface NotificationMessage {
  /** The recipient's address on this channel: E.164 for WhatsApp and SMS, else an email. */
  readonly to: string;
  /** The store it is sent for: its own WhatsApp number sends it when it can (P5-10). */
  readonly storeId?: string;
  readonly purpose: NotificationPurpose;
  readonly locale: 'ar' | 'en';
  /** The plain text: the SMS itself, the email's text part, the local inbox's body. */
  readonly text: string;
  /** The email's subject. */
  readonly subject?: string;
  /** The email's HTML part. */
  readonly html?: string;
  /** WhatsApp needs an approved template for messages the business starts. */
  readonly whatsappTemplate?: WhatsappTemplateMessage;
  /** The email's sender, when the store's (P4-09); the platform's otherwise. */
  readonly from?: MailSender | undefined;
  /** Where email replies go. */
  readonly replyTo?: string | undefined;
}

/** A channel's provider. */
export interface NotificationChannel {
  readonly name: NotificationChannelName;
  /**
   * Sends one message.
   *
   * @param message - Recipient and content.
   * @returns The provider's id for the message.
   * @throws NotificationSendError when the provider refuses it or cannot be reached.
   */
  send(message: NotificationMessage): Promise<{ readonly providerMessageId: string }>;
}

/** A message a channel could not send: permanent (no retry can fix it) or not. */
export class NotificationSendError extends Error {
  /** A short code for the log, e.g. `whatsapp_131026` or `network`; never personal data. */
  readonly code: string;
  /** Whether trying again cannot help (an invalid number, a missing template). */
  readonly permanent: boolean;

  /**
   * Records why a message was not sent.
   *
   * @param code - The short code.
   * @param permanent - Whether a retry cannot help.
   */
  constructor(code: string, permanent: boolean) {
    super(`notification not sent: ${code}`);
    this.name = 'NotificationSendError';
    this.code = code;
    this.permanent = permanent;
  }
}

/** The local inbox's domain for a channel: `<number without +>@whatsapp.local`. */
const LOCAL_INBOX_DOMAINS = { whatsapp: 'whatsapp.local', sms: 'sms.local' } as const;

/**
 * Builds the local WhatsApp or SMS channel: each message becomes an email to Mailpit at
 * `<number>@whatsapp.local` (or `sms.local`), its text the message's text, so development and
 * tests read it like any other email. Never used in production.
 *
 * @param mailer - The SMTP mailer pointing at Mailpit.
 * @param name - `whatsapp` or `sms`.
 * @param sender - A store's own number, shown in the subject (P5-10); the platform's otherwise.
 * @returns The channel.
 * @see waitForEmail - reads it in tests.
 */
export function createLocalMessageChannel(
  mailer: Mailer,
  name: 'whatsapp' | 'sms',
  sender?: string,
): NotificationChannel {
  return {
    name,
    async send(message) {
      const code = message.whatsappTemplate?.code;
      try {
        await mailer.sendMail({
          to: `${message.to.replace(/^\+/u, '')}@${LOCAL_INBOX_DOMAINS[name]}`,
          // A store's own number shows in the subject (P5-10): `[whatsapp +962…] purpose`.
          subject: `[${sender ? `${name} ${sender}` : name}] ${message.purpose}`,
          text: code && !message.text.includes(code) ? `${message.text}\n${code}` : message.text,
          html: '',
        });
      } catch {
        throw new NotificationSendError('local_unreachable', false);
      }
      return { providerMessageId: `local-${randomUUID()}` };
    },
  };
}

/**
 * Builds the email channel over the platform's mailer (Mailpit locally, SES at launch).
 *
 * @param mailer - The SMTP mailer.
 * @returns The channel.
 */
export function createEmailChannel(mailer: Mailer): NotificationChannel {
  return {
    name: 'email',
    async send(message) {
      try {
        await mailer.sendMail({
          to: message.to,
          subject: message.subject ?? message.text.slice(0, 80),
          text: message.text,
          html: message.html ?? '',
          from: message.from,
          replyTo: message.replyTo,
        });
      } catch {
        throw new NotificationSendError('smtp_failed', false);
      }
      return { providerMessageId: `smtp-${randomUUID()}` };
    },
  };
}
