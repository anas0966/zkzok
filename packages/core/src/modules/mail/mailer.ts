/**
 * Outgoing email over SMTP (Mailpit locally, Amazon SES at launch, ADR-0008).
 * @module mail
 */
import { createTransport } from 'nodemailer';

/** A sender: a display name and an address, kept apart so no name can forge a header. */
export interface MailSender {
  readonly name: string;
  readonly address: string;
}

/** One email to one recipient. */
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Who it is from, when not the platform's own `From` (a store's order emails, P4-09). */
  readonly from?: MailSender | undefined;
  /** Where replies go, when not the sender. */
  readonly replyTo?: string | undefined;
}

/** Sends emails; replaceable in tests. */
export interface Mailer {
  /**
   * Sends one email.
   *
   * @param email - Recipient and content.
   * @returns Resolves once the SMTP server accepted it.
   * @throws Error when the server refuses it or cannot be reached.
   */
  sendMail(email: OutgoingEmail): Promise<void>;
  /**
   * Closes pooled connections.
   *
   * @returns Nothing.
   */
  close(): void;
}

/** What `createSmtpMailer` needs. */
export interface SmtpMailerOptions {
  /** `smtp://` or `smtps://` URL, credentials included when the server needs them. */
  readonly url: string;
  /** The `From` header, e.g. `zkzok <no-reply@zkzok.com>`. */
  readonly from: string;
}

/**
 * Creates a mailer over a pooled SMTP connection.
 *
 * @param options - Server URL and sender.
 * @returns The mailer.
 * @see renderIdentityEmail - builds the emails it sends.
 */
export function createSmtpMailer({ url, from }: SmtpMailerOptions): Mailer {
  const transport = createTransport(url, { from });
  return {
    async sendMail({ to, subject, text, html, from: sender, replyTo }) {
      await transport.sendMail({
        to,
        // A subject is one line: no line break can add a header.
        subject: subject.replaceAll(/[\r\n]+/gu, ' '),
        text,
        html,
        ...(sender
          ? { from: { name: sender.name.replaceAll(/[\r\n]+/gu, ' '), address: sender.address } }
          : {}),
        ...(replyTo ? { replyTo } : {}),
      });
    },
    close() {
      transport.close();
    },
  };
}

/**
 * Reads the address of a `From` header such as `zkzok <no-reply@zkzok.com>`.
 *
 * @param from - The header.
 * @returns The address alone.
 */
export function readMailboxAddress(from: string): string {
  return /<([^<>\s]+@[^<>\s]+)>\s*$/u.exec(from)?.[1] ?? from.trim();
}
