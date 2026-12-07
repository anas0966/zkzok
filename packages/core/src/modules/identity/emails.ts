/**
 * Emails of the identity module, in the recipient's language: subject, plain text and HTML,
 * every sentence from `messages/<locale>.json`.
 * @module identity
 */
import { createTranslator, getTextDirection, type SupportedLocale } from '@zkzok/i18n';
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

/** Characters that change meaning inside HTML text or a quoted attribute. */
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escapes text for HTML content or a double-quoted attribute.
 *
 * @param text - Untrusted text, e.g. a user's name.
 * @returns The text with `& < > " '` escaped.
 */
function encodeHtmlEntities(text: string): string {
  return text.replaceAll(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** One block of an email body. */
type EmailBlock =
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | { readonly type: 'link'; readonly label: string; readonly url: string };

/**
 * Lays the blocks out as plain text: one paragraph per block, links as `label: url`.
 *
 * @param blocks - The body.
 * @returns The plain-text body.
 */
function renderTextBody(blocks: readonly EmailBlock[]): string {
  return blocks
    .map((block) => (block.type === 'link' ? `${block.label}: ${block.url}` : block.text))
    .join('\n\n');
}

/**
 * Lays the blocks out as a minimal, inline-styled HTML document in the language's direction.
 * Every value is escaped.
 *
 * @param blocks - The body.
 * @param locale - Sets `lang` and `dir`.
 * @returns The HTML document.
 */
function renderHtmlBody(blocks: readonly EmailBlock[], locale: SupportedLocale): string {
  const body = blocks
    .map((block) => {
      if (block.type === 'code') {
        return `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:16px 0" dir="ltr">${encodeHtmlEntities(block.text)}</p>`;
      }
      if (block.type === 'link') {
        return `<p style="margin:16px 0"><a href="${encodeHtmlEntities(block.url)}" style="font-weight:600">${encodeHtmlEntities(block.label)}</a></p>`;
      }
      return `<p style="margin:12px 0">${encodeHtmlEntities(block.text)}</p>`;
    })
    .join('');
  return `<!doctype html><html lang="${locale}" dir="${getTextDirection(locale)}"><body style="font-family:system-ui,sans-serif;line-height:1.6">${body}</body></html>`;
}

/**
 * Renders an identity email in the recipient's language.
 *
 * @param email - Which email and its values.
 * @param locale - The recipient's language.
 * @returns Subject, plain text and HTML.
 * @see createTranslator - every sentence comes from the identity catalogs.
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
  return { subject, text: renderTextBody(blocks), html: renderHtmlBody(blocks, locale) };
}
