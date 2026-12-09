/**
 * Emails of the identity module, in the recipient's language: subject, plain text and HTML,
 * every sentence from `messages/<locale>.json`.
 * @module identity
 */
import { createTranslator, type SupportedLocale } from '@zkzok/i18n';
import { renderEmailDocument, type EmailBlock } from '../mail/index.ts';
import ar from './messages/ar.json' with { type: 'json' };
import en from './messages/en.json' with { type: 'json' };

/** Identity email catalogs; English is the reference. */
export type IdentityEmailCatalog = typeof en;

/** Catalogs per language, checked for parity by the tests. */
export const IDENTITY_EMAIL_CATALOGS: Readonly<Record<SupportedLocale, IdentityEmailCatalog>> = {
  en,
  ar,
};

/** What each identity email needs. */
export type IdentityEmail =
  | {
      /** The 6-digit code that confirms an email address (screen 02). */
      readonly kind: 'verification';
      readonly code: string;
      readonly expiresInMinutes: number;
    }
  | {
      /** The link that opens screen 52. */
      readonly kind: 'passwordReset';
      readonly name: string;
      readonly url: string;
      readonly expiresInMinutes: number;
    }
  | {
      /** Tells the owner someone tried to sign up with their address (no enumeration). */
      readonly kind: 'existingAccount';
      readonly name: string;
      readonly url: string;
    };

/** A rendered email, ready for `Mailer.sendMail`. */
export interface RenderedEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
}

/**
 * Renders an identity email in the recipient's language.
 *
 * @param email - Which email and its values.
 * @param locale - The recipient's language.
 * @returns Subject, plain text and HTML.
 * @see createTranslator - every sentence comes from the identity catalogs.
 * @see renderEmailDocument - the shared layout.
 */
export function renderIdentityEmail(email: IdentityEmail, locale: SupportedLocale): RenderedEmail {
  const t = createTranslator(locale, IDENTITY_EMAIL_CATALOGS[locale]);
  const formatGreeting = (name: string): string =>
    name.trim() ? t('email.greeting', { name: name.trim() }) : t('email.greetingAnonymous');
  let subject: string;
  let blocks: EmailBlock[];
  switch (email.kind) {
    case 'verification':
      subject = t('email.verification.subject', { code: email.code });
      blocks = [
        { type: 'paragraph', text: t('email.greetingAnonymous') },
        { type: 'paragraph', text: t('email.verification.intro') },
        { type: 'code', text: email.code },
        {
          type: 'paragraph',
          text: t('email.verification.expiry', { minutes: email.expiresInMinutes }),
        },
        { type: 'paragraph', text: t('email.verification.ignore') },
      ];
      break;
    case 'passwordReset':
      subject = t('email.passwordReset.subject');
      blocks = [
        { type: 'paragraph', text: formatGreeting(email.name) },
        { type: 'paragraph', text: t('email.passwordReset.intro') },
        { type: 'link', label: t('email.passwordReset.action'), url: email.url },
        {
          type: 'paragraph',
          text: t('email.passwordReset.expiry', { minutes: email.expiresInMinutes }),
        },
        { type: 'paragraph', text: t('email.passwordReset.ignore') },
      ];
      break;
    case 'existingAccount':
      subject = t('email.existingAccount.subject');
      blocks = [
        { type: 'paragraph', text: formatGreeting(email.name) },
        { type: 'paragraph', text: t('email.existingAccount.intro') },
        { type: 'link', label: t('email.existingAccount.action'), url: email.url },
        { type: 'paragraph', text: t('email.existingAccount.forgot') },
        { type: 'paragraph', text: t('email.existingAccount.ignore') },
      ];
      break;
  }
  blocks.push({ type: 'paragraph', text: t('email.footer') });
  return { subject, ...renderEmailDocument(blocks, locale) };
}
