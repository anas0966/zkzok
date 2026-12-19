/**
 * The content page editor's form (P3-06b): texts kept per store language, read and written in
 * the language being edited, and turned into what the API saves (the store's own language
 * needs a title; emptied texts are dropped; the schedule is a moment).
 * @module admin
 */
import type { ContentPageInput, ContentPageRecord } from './content-pages-api.ts';
import {
  formatLocalDateTime,
  parseLocalDateTime,
  type ProductFormErrors,
} from './product-editor/form.ts';

/** Texts by language, as the editor holds them. */
export type PageTexts = Readonly<Partial<Record<string, string>>>;

/** The texts a page keeps per language. */
export type ContentPageTextField = 'title' | 'bodyHtml' | 'seoTitle' | 'seoDescription';

/** The editor's form. */
export interface ContentPageForm {
  readonly title: PageTexts;
  readonly bodyHtml: PageTexts;
  readonly seoTitle: PageTexts;
  readonly seoDescription: PageTexts;
  /** The address; empty builds it from the title. */
  readonly handle: string;
  readonly published: boolean;
  /** `datetime-local` value, or empty for at once. */
  readonly publishAt: string;
}

/** The fields of a saved page the form needs. */
type SavedContentPage = Pick<
  ContentPageRecord,
  'handle' | 'title' | 'bodyHtml' | 'seoTitle' | 'seoDescription' | 'published' | 'publishAt'
>;

/**
 * The form of a new page: shown, with no texts.
 *
 * @returns The form.
 */
export function createEmptyContentPageForm(): ContentPageForm {
  return {
    title: {},
    bodyHtml: {},
    seoTitle: {},
    seoDescription: {},
    handle: '',
    published: true,
    publishAt: '',
  };
}

/**
 * Reads texts by language from the API's JSON, keeping strings only.
 *
 * @param value - The JSON value.
 * @returns The texts.
 */
export function readPageTexts(value: unknown): PageTexts {
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * Turns a saved page into the editor's form.
 *
 * @param page - The page as the API sends it.
 * @returns The form.
 */
export function convertContentPageToForm(page: SavedContentPage): ContentPageForm {
  return {
    title: readPageTexts(page.title),
    bodyHtml: readPageTexts(page.bodyHtml),
    seoTitle: readPageTexts(page.seoTitle),
    seoDescription: readPageTexts(page.seoDescription),
    handle: page.handle,
    published: page.published,
    publishAt: page.publishAt ? formatLocalDateTime(page.publishAt) : '',
  };
}

/**
 * Reads a text in one language.
 *
 * @param form - The form.
 * @param field - The text.
 * @param locale - The language.
 * @returns The text, or `''`.
 */
export function readContentPageText(
  form: ContentPageForm,
  field: ContentPageTextField,
  locale: string,
): string {
  return form[field][locale] ?? '';
}

/**
 * Writes a text in one language, keeping the others; the form itself is not changed.
 *
 * @param form - The form.
 * @param field - The text.
 * @param locale - The language.
 * @param value - The new text.
 * @returns The new form.
 */
export function writeContentPageText(
  form: ContentPageForm,
  field: ContentPageTextField,
  locale: string,
  value: string,
): ContentPageForm {
  return { ...form, [field]: { ...form[field], [locale]: value } };
}

/**
 * Tells whether a text has nothing to show: blank, or rich text with no words (`<p></p>`).
 *
 * @param text - The text.
 * @returns True when it is empty.
 */
function isPageTextEmpty(text: string): boolean {
  return (
    text
      .replace(/<[^>]*>/gu, '')
      .replace(/&nbsp;/gu, ' ')
      .trim() === ''
  );
}

/**
 * Keeps the texts that say something, trimmed (rich text is sent as written).
 *
 * @param texts - The texts by language.
 * @param rich - Whether they are rich text.
 * @returns The texts to save.
 */
export function filterFilledTexts(texts: PageTexts, rich = false): Record<string, string> {
  return Object.fromEntries(
    Object.entries(texts).flatMap(([locale, text]) =>
      text === undefined || isPageTextEmpty(text) ? [] : [[locale, rich ? text : text.trim()]],
    ),
  );
}

/**
 * Checks the form and turns it into what the API saves.
 *
 * @param form - The form.
 * @param defaultLanguage - The store's language, whose title is needed.
 * @returns The input, or the problems by field (`title.ar`), as the server names them.
 */
export function convertContentPageFormToInput(
  form: ContentPageForm,
  defaultLanguage: string,
): { readonly input: ContentPageInput } | { readonly errors: ProductFormErrors } {
  const title = filterFilledTexts(form.title);
  if (!title[defaultLanguage]) return { errors: { [`title.${defaultLanguage}`]: 'required' } };
  const handle = form.handle.trim();
  return {
    input: {
      title,
      bodyHtml: filterFilledTexts(form.bodyHtml, true),
      seoTitle: filterFilledTexts(form.seoTitle),
      seoDescription: filterFilledTexts(form.seoDescription),
      ...(handle ? { handle } : {}),
      published: form.published,
      publishAt: parseLocalDateTime(form.publishAt),
    },
  };
}
