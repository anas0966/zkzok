/**
 * Pure rules of content pages (P3-06b): limits, the input a save takes, checking its
 * languages against the store's, and choosing the texts a shopper sees.
 * @module online-store
 */
import { z } from 'zod';
import { parseServiceInput, ServiceError } from '../../errors.ts';
import { createProductHandle, PRODUCT_LIMITS } from '../catalog/index.ts';
import type { LocalizedTexts } from './schema.ts';
import { chooseLocalizedText } from './theme-settings.ts';

/** Why a content page request was refused. */
export type ContentPageErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'FORBIDDEN' | 'ARCHIVED' | 'HANDLE_TAKEN' | 'LIMIT_REACHED';

/** A refused content page request. */
export class ContentPageError extends ServiceError<ContentPageErrorCode> {}

/** How many pages a store may have, and how long their texts may be (as products'). */
export const PAGE_LIMITS = {
  perStore: 500,
  /** Pages one bulk action may touch. */
  perAction: 250,
  titleLength: PRODUCT_LIMITS.titleLength,
  handleLength: PRODUCT_LIMITS.handleLength,
  /** Content HTML as sent, before sanitizing, per language. */
  bodyLength: PRODUCT_LIMITS.descriptionLength,
  seoTitleLength: PRODUCT_LIMITS.seoTitleLength,
  seoDescriptionLength: PRODUCT_LIMITS.seoDescriptionLength,
} as const;

/**
 * Texts by language, each limited in length; empty ones are dropped. Which languages are
 * allowed depends on the store, so `checkContentPageLanguages` checks them after.
 *
 * @param max - The longest text.
 * @returns The schema.
 */
function createPageTexts(max: number) {
  return z
    .record(z.string().max(10), z.string().trim().max(max))
    .default({})
    .transform((texts) =>
      Object.fromEntries(Object.entries(texts).filter(([, text]) => text !== '')),
    );
}

/** What saving a content page takes. */
const CONTENT_PAGE_INPUT = z.object({
  title: createPageTexts(PAGE_LIMITS.titleLength),
  bodyHtml: createPageTexts(PAGE_LIMITS.bodyLength),
  /** The address; built from the title when absent. */
  handle: z.string().max(PAGE_LIMITS.handleLength).transform(createProductHandle).optional(),
  published: z.boolean().default(true),
  publishAt: z.coerce
    .date()
    .nullish()
    .transform((value) => value ?? null),
  seoTitle: createPageTexts(PAGE_LIMITS.seoTitleLength),
  seoDescription: createPageTexts(PAGE_LIMITS.seoDescriptionLength),
});

/** A content page as sent by the admin. */
export type ContentPageInput = z.input<typeof CONTENT_PAGE_INPUT>;

/** A content page as checked. */
export type ParsedContentPage = z.output<typeof CONTENT_PAGE_INPUT>;

/** Ids of the pages a bulk action touches. */
const PAGE_IDS = z.array(z.uuid()).max(PAGE_LIMITS.perAction);

/**
 * Validates a content page's input, naming the first field at fault.
 *
 * @param input - The input.
 * @returns The checked input.
 * @throws ContentPageError `VALIDATION` naming the field (`bodyHtml.ar`).
 * @see checkContentPageLanguages - its languages, once the store is known.
 */
export function parseContentPageInput(input: ContentPageInput): ParsedContentPage {
  return parseServiceInput(
    CONTENT_PAGE_INPUT,
    input,
    (field) => new ContentPageError('VALIDATION', field),
  );
}

/**
 * Validates the ids of a bulk action.
 *
 * @param ids - The pages.
 * @returns The ids.
 * @throws ContentPageError `VALIDATION` (`ids`).
 */
export function parseContentPageIds(ids: readonly string[]): string[] {
  return parseServiceInput(PAGE_IDS, ids, () => new ContentPageError('VALIDATION', 'ids'));
}

/**
 * Checks a page's texts against the store's languages: none in a language it does not offer,
 * and a title in its own.
 *
 * @param page - The checked input.
 * @param store - The store's languages.
 * @param store.languages - The languages it offers.
 * @param store.defaultLanguage - Its own language.
 * @throws ContentPageError `VALIDATION` naming the text (`title.fr`, `title.ar`).
 */
export function checkContentPageLanguages(
  page: ParsedContentPage,
  store: { readonly languages: readonly string[]; readonly defaultLanguage: string },
): void {
  const fields = ['title', 'bodyHtml', 'seoTitle', 'seoDescription'] as const;
  for (const field of fields) {
    const stray = Object.keys(page[field]).find((language) => !store.languages.includes(language));
    if (stray !== undefined) throw new ContentPageError('VALIDATION', `${field}.${stray}`);
  }
  if (!page.title[store.defaultLanguage]) {
    throw new ContentPageError('VALIDATION', `title.${store.defaultLanguage}`);
  }
}

/** A content page as the storefront shows it, in one language. */
export interface StorefrontContentPage {
  readonly handle: string;
  readonly title: string;
  /** Sanitized when saved (ADR-0016). */
  readonly bodyHtml: string;
  readonly seo: { readonly title: string; readonly description: string | null };
}

/**
 * Picks a page's texts in the shopper's language, each falling back to the store's; the
 * listing's title falls back to the page's.
 *
 * @param page - The page as saved.
 * @param page.handle - Its address.
 * @param page.title - Its titles.
 * @param page.bodyHtml - Its contents.
 * @param page.seoTitle - Its listing titles.
 * @param page.seoDescription - Its listing descriptions.
 * @param locale - The shopper's language.
 * @param defaultLocale - The store's language.
 * @returns The page to render.
 * @see chooseLocalizedText - each text.
 */
export function translateContentPage(
  page: {
    readonly handle: string;
    readonly title: LocalizedTexts;
    readonly bodyHtml: LocalizedTexts;
    readonly seoTitle: LocalizedTexts;
    readonly seoDescription: LocalizedTexts;
  },
  locale: string,
  defaultLocale: string,
): StorefrontContentPage {
  const title = chooseLocalizedText(page.title, locale, defaultLocale) ?? page.handle;
  return {
    handle: page.handle,
    title,
    bodyHtml: chooseLocalizedText(page.bodyHtml, locale, defaultLocale) ?? '',
    seo: {
      title: chooseLocalizedText(page.seoTitle, locale, defaultLocale) ?? title,
      description: chooseLocalizedText(page.seoDescription, locale, defaultLocale),
    },
  };
}
