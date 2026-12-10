/**
 * Product descriptions are HTML sanitized when written (ADR-0016): only an allowlist of
 * formatting survives, so what the database holds is safe to show anywhere.
 * @module catalog
 */
import sanitizeHtml from 'sanitize-html';

/** Blocks whose direction a writer may set (Arabic and English in one description). */
const DIRECTIONAL = ['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'blockquote'];

/** Directions an element may declare. */
const DIRECTIONS = new Set(['rtl', 'ltr', 'auto']);

/**
 * Keeps an element's `dir` only when it is a real direction.
 *
 * @param tagName - The element.
 * @param attribs - Its attributes (already reduced to the allowed ones).
 * @returns The element, without an unknown `dir`.
 */
function filterDirection(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const dir = attribs['dir'];
  return { tagName, attribs: dir && DIRECTIONS.has(dir) ? { dir } : {} };
}

/** The allowlist: structure, emphasis and links; nothing that runs, embeds or restyles. */
const RICH_TEXT_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [...DIRECTIONAL, 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'a'],
  allowedAttributes: {
    a: ['href', 'rel'],
    ...Object.fromEntries(DIRECTIONAL.map((tag) => [tag, ['dir']])),
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesAppliedToAttributes: ['href'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
  nonTextTags: [
    'script',
    'style',
    'textarea',
    'option',
    'noscript',
    'svg',
    'math',
    'iframe',
    'object',
  ],
  transformTags: {
    ...Object.fromEntries(DIRECTIONAL.map((tag) => [tag, filterDirection])),
    a: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...(attribs['href'] ? { href: attribs['href'] } : {}),
        rel: 'noopener noreferrer nofollow',
      },
    }),
  },
};

/**
 * Sanitizes a description: keeps paragraphs, headings (h2–h4), lists, quotes, emphasis and
 * `http`/`https`/`mailto` links (with `rel="noopener noreferrer nofollow"`), and an element's
 * `dir`; drops everything else (scripts, styles, frames, images, event handlers). Text of a
 * dropped element is kept unless the element only holds code (`script`, `style`, `svg`…).
 *
 * @param html - The HTML as written or imported.
 * @returns Safe HTML; empty when nothing visible remains.
 */
export function sanitizeRichText(html: string): string {
  const clean = sanitizeHtml(html, RICH_TEXT_OPTIONS).trim();
  return clean.replace(/<p(?: dir="[a-z]+")?>\s*<\/p>/gu, '').trim();
}
