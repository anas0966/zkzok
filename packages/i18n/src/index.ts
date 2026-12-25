/**
 * Public entry of @zkzok/i18n: no React and no DOM, so the server and mobile can use it.
 * React binding: `@zkzok/i18n/react`. Browser `<html>` helper: `@zkzok/i18n/document`.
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
export {
  formatCurrency,
  formatDate,
  formatLanguageName,
  formatList,
  formatFileSize,
  formatNumber,
  formatRegionName,
} from './format.ts';
export {
  compareCatalogs,
  compileMessageCatalog,
  type CatalogProblem,
  type CompiledMessageCatalog,
} from './catalog.ts';
