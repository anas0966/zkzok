/**
 * The shared layout of every email: blocks of text laid out as plain text and as a minimal,
 * inline-styled HTML document in the recipient's language direction. Modules write their
 * sentences (from their own catalogs) and hand the blocks here, so no module repeats it.
 * @module mail
 */
import { getTextDirection, type SupportedLocale } from '@zkzok/i18n';

/** One block of an email body. */
export type EmailBlock =
  | { readonly type: 'paragraph'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | { readonly type: 'link'; readonly label: string; readonly url: string }
  /** Label and value pairs, e.g. each store and the role in it (team invite, screen 171). */
  | {
      readonly type: 'rows';
      readonly rows: readonly { readonly label: string; readonly value: string }[];
    };

/** An email body in both formats. */
export interface RenderedEmailBody {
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

/**
 * Lays one block out as plain text.
 *
 * @param block - The block.
 * @returns Its text form.
 */
function renderTextBlock(block: EmailBlock): string {
  switch (block.type) {
    case 'link':
      return `${block.label}: ${block.url}`;
    case 'rows':
      return block.rows.map((row) => `${row.label}: ${row.value}`).join('\n');
    default:
      return block.text;
  }
}

/**
 * Lays one block out as inline-styled HTML; every value is escaped.
 *
 * @param block - The block.
 * @returns Its HTML.
 */
function renderHtmlBlock(block: EmailBlock): string {
  switch (block.type) {
    case 'code':
      return `<p style="font-size:28px;letter-spacing:6px;font-weight:700;margin:16px 0" dir="ltr">${encodeHtmlEntities(block.text)}</p>`;
    case 'link':
      return `<p style="margin:16px 0"><a href="${encodeHtmlEntities(block.url)}" style="font-weight:600">${encodeHtmlEntities(block.label)}</a></p>`;
    case 'rows':
      return `<table role="presentation" style="width:100%;border-collapse:collapse;background:#f4f4f5;margin:16px 0">${block.rows
        .map(
          (row) =>
            `<tr><td style="padding:6px 12px">${encodeHtmlEntities(row.label)}</td><td style="padding:6px 12px;font-weight:600;text-align:end">${encodeHtmlEntities(row.value)}</td></tr>`,
        )
        .join('')}</table>`;
    default:
      return `<p style="margin:12px 0">${encodeHtmlEntities(block.text)}</p>`;
  }
}

/**
 * Renders an email body as plain text (one paragraph per block) and as an HTML document
 * whose `lang` and `dir` follow the recipient's language.
 *
 * @param blocks - The body, already translated.
 * @param locale - The recipient's language.
 * @returns Plain text and HTML.
 * @see renderIdentityEmail - identity emails.
 * @see renderTeamEmail - the team invite (screen 171).
 */
export function renderEmailDocument(
  blocks: readonly EmailBlock[],
  locale: SupportedLocale,
): RenderedEmailBody {
  const body = blocks.map((block) => renderHtmlBlock(block)).join('');
  return {
    text: blocks.map((block) => renderTextBlock(block)).join('\n\n'),
    html: `<!doctype html><html lang="${locale}" dir="${getTextDirection(locale)}"><body style="font-family:system-ui,sans-serif;line-height:1.6">${body}</body></html>`,
  };
}
