/**
 * Public entry of the mail module.
 * @module mail
 */
export {
  createSmtpMailer,
  readMailboxAddress,
  type MailSender,
  type Mailer,
  type OutgoingEmail,
  type SmtpMailerOptions,
} from './mailer.ts';
export { renderEmailDocument, type EmailBlock, type RenderedEmailBody } from './render.ts';
