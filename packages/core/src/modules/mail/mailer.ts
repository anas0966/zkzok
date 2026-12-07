/**
 * Outgoing email over SMTP (Mailpit locally, Amazon SES at launch, ADR-0008).
 * @module mail
 */
import { createTransport } from 'nodemailer';

/** One email to one recipient. */
export interface OutgoingEmail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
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
    async sendMail({ to, subject, text, html }) {
      await transport.sendMail({ to, subject, text, html });
    },
    close() {
      transport.close();
    },
  };
}
