/**
 * The translation tab's form (Figma 18b): a product's texts in one of the store's other
 * languages, beside the default language's. Pure functions: the saved translation to the
 * form, the form to the API input, and how much of the product is translated.
 * @module admin
 */
import type {
  ProductRecord,
  ProductTranslationInput,
  ProductTranslationRecord,
} from '../products-api.ts';

/** What the translation tab edits; an empty text means "show the default language's". */
export interface TranslationForm {
  readonly title: string;
  readonly descriptionHtml: string;
  readonly seoTitle: string;
  readonly seoDescription: string;
  /** Option names, by option id. */
  readonly optionNames: Readonly<Record<string, string>>;
  /** Option values, by option id, then by the value in the default language. */
  readonly optionValues: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Images' alternative text, by image id. */
  readonly mediaAlt: Readonly<Record<string, string>>;
}

/** How much of a product is translated: fields with a translation, of those with text. */
export interface TranslationProgress {
  readonly translated: number;
  readonly total: number;
}

/**
 * Turns a saved translation (or none) into the form.
 *
 * @param translation - The saved translation, if any.
 * @returns The form.
 * @see convertTranslationFormToInput - the way back.
 */
export function convertTranslationToForm(
  translation: ProductTranslationRecord | undefined,
): TranslationForm {
  return {
    title: translation?.title ?? '',
    descriptionHtml: translation?.descriptionHtml ?? '',
    seoTitle: translation?.seoTitle ?? '',
    seoDescription: translation?.seoDescription ?? '',
    optionNames: Object.fromEntries(
      (translation?.options ?? []).map((option) => [option.optionId, option.name ?? '']),
    ),
    optionValues: Object.fromEntries(
      (translation?.options ?? []).map((option) => [
        option.optionId,
        Object.fromEntries(option.values.map((value) => [value.value, value.translation])),
      ]),
    ),
    mediaAlt: Object.fromEntries(
      (translation?.mediaAlt ?? []).map((item) => [item.mediaId, item.alt]),
    ),
  };
}

/**
 * Trims a text and turns an empty one into `null`.
 *
 * @param text - As typed.
 * @returns The text, or `null`.
 */
function readOptionalText(text: string | undefined): string | null {
  const trimmed = text?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * Turns the form into the API input: texts trimmed, empty ones left out, and only the
 * product's current options, values and images (a translation of something removed since
 * is dropped here).
 *
 * @param locale - The language.
 * @param form - The form.
 * @param product - The product, for its options and images.
 * @returns The input.
 * @see convertTranslationToForm - the way out.
 */
export function convertTranslationFormToInput(
  locale: ProductTranslationInput['locale'],
  form: TranslationForm,
  product: Pick<ProductRecord, 'options' | 'media'>,
): ProductTranslationInput {
  const options = product.options.flatMap((option) => {
    const name = readOptionalText(form.optionNames[option.id]);
    const values = option.values.flatMap((value) => {
      const translation = readOptionalText(form.optionValues[option.id]?.[value]);
      return translation === null ? [] : [{ value, translation }];
    });
    return name === null && values.length === 0 ? [] : [{ optionId: option.id, name, values }];
  });
  const mediaAlt = product.media.flatMap((image) => {
    const alt = readOptionalText(form.mediaAlt[image.id]);
    return alt === null ? [] : [{ mediaId: image.id, alt }];
  });
  return {
    locale,
    title: readOptionalText(form.title),
    descriptionHtml: readOptionalText(form.descriptionHtml),
    seoTitle: readOptionalText(form.seoTitle),
    seoDescription: readOptionalText(form.seoDescription),
    options,
    mediaAlt,
  };
}

/**
 * Counts the product's texts in the default language and how many the form translates.
 * Texts empty in the default language are not counted (there is nothing to translate).
 *
 * @param product - The product in the default language.
 * @param form - The translation.
 * @returns Translated and total.
 */
export function measureTranslationProgress(
  product: Pick<
    ProductRecord,
    'title' | 'descriptionHtml' | 'seoTitle' | 'seoDescription' | 'options' | 'media'
  >,
  form: TranslationForm,
): TranslationProgress {
  const pairs: [source: string | null, translation: string | undefined][] = [
    [product.title, form.title],
    [product.descriptionHtml, form.descriptionHtml],
    [product.seoTitle, form.seoTitle],
    [product.seoDescription, form.seoDescription],
    ...product.options.flatMap((option): [string, string | undefined][] => [
      [option.name, form.optionNames[option.id]],
      ...option.values.map((value): [string, string | undefined] => [
        value,
        form.optionValues[option.id]?.[value],
      ]),
    ]),
    ...product.media.map((image): [string, string | undefined] => [
      image.alt,
      form.mediaAlt[image.id],
    ]),
  ];
  const counted = pairs.filter(([source]) => readOptionalText(source ?? '') !== null);
  return {
    total: counted.length,
    translated: counted.filter(([, translation]) => readOptionalText(translation) !== null).length,
  };
}

/**
 * The share translated, as a whole percentage (100 when there is nothing to translate).
 *
 * @param progress - Translated and total.
 * @returns 0 to 100.
 */
export function calculateTranslationPercent(progress: TranslationProgress): number {
  return progress.total === 0 ? 100 : Math.floor((progress.translated * 100) / progress.total);
}
