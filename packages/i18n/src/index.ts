/**
 * Public entry of @zkzok/i18n (framework-free). React binding: `@zkzok/i18n/react`.
 * Messages: `@zkzok/i18n/messages/<locale>.json`.
 * @module i18n
 */
export {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  getTextDirection,
  isSupportedLocale,
  parseAcceptLanguage,
  resolveLocale,
  toIntlLocale,
  type SupportedLocale,
} from './locales.ts';
export {
  createTranslator,
  wrapBidiIsolate,
  type MessageCatalog,
  type MessageValues,
  type TranslationError,
  type Translator,
  type TranslatorOptions,
} from './translator.ts';
export { formatCurrency, formatDate, formatList, formatNumber } from './format.ts';
export { compareCatalogs, type CatalogProblem } from './catalog.ts';
export { applyDocumentLocale } from './document.ts';
