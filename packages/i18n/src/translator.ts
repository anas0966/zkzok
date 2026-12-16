/**
 * Message translation with ICU syntax (FormatJS), for browser, server and mobile.
 * @module i18n
 */
import { TYPE, type MessageFormatElement } from '@formatjs/icu-messageformat-parser';
import { IntlMessageFormat, type Formatters, type PrimitiveType } from 'intl-messageformat';
import { readDateTimeFormat, readNumberFormat, readPluralRules } from './format.ts';
import { toIntlLocale, type SupportedLocale } from './locales.ts';

/**
 * Formatters every message shares. By default each compiled message keeps its own, so a
 * screen of messages with numbers or plurals built a new Intl formatter per message.
 */
const SHARED_MESSAGE_FORMATTERS: Formatters = {
  // FormatJS types a newer options shape than TypeScript's lib; the values are the same.
  getNumberFormat: (locales, options) =>
    readNumberFormat(locales, options as Intl.NumberFormatOptions | undefined),
  getDateTimeFormat: readDateTimeFormat,
  getPluralRules: readPluralRules,
};

/** First-strong isolate and pop-directional-isolate (Unicode bidi). */
const FIRST_STRONG_ISOLATE = '⁨';
const POP_DIRECTIONAL_ISOLATE = '⁩';

/**
 * A message catalog: key → ICU message. In a production build the values arrive already
 * parsed (`compileMessageCatalog`); the type stays the JSON's for key checking.
 */
export type MessageCatalog = Readonly<Record<string, string>>;

/** Values a message can take; text values are isolated by default. */
export type MessageValues = Readonly<Record<string, PrimitiveType>>;

/** A problem met while translating; the translator keeps going. */
export interface TranslationError {
  /** The message key. */
  readonly key: string;
  /** Why it failed. */
  readonly reason: 'missing' | 'format';
  /** The underlying error, for `format`. */
  readonly cause?: unknown;
}

/** Options of `createTranslator`. */
export interface TranslatorOptions {
  /** Wrap text arguments in bidi isolates (default true). Turn off for plain-text sinks such as SMS. */
  readonly isolateArguments?: boolean;
  /** Called for a missing key or a broken message; the key itself is returned instead. */
  readonly onError?: (error: TranslationError) => void;
  /** Region for number formatting inside messages, e.g. `SA`. */
  readonly region?: string;
}

/** Translates a key of the catalog `C` with optional values. */
export type Translator<C extends MessageCatalog = MessageCatalog> = (
  key: Extract<keyof C, string>,
  values?: MessageValues,
) => string;

/**
 * Wraps text in Unicode isolates so it keeps its own direction inside a sentence, e.g. an
 * order number or an English product name in an Arabic sentence.
 *
 * @param text - The text to isolate.
 * @returns The text between FSI and PDI (invisible characters).
 */
export function wrapBidiIsolate(text: string): string {
  return `${FIRST_STRONG_ISOLATE}${text}${POP_DIRECTIONAL_ISOLATE}`;
}

/**
 * Lists the arguments a message prints as text (`{name}`), not those used to choose a
 * branch (`select`, `plural`), so only the printed ones get isolated.
 *
 * @param elements - The parsed message.
 * @param names - Set to add the names to.
 * @returns The same set.
 */
function collectPrintedArguments(
  elements: readonly MessageFormatElement[],
  names = new Set<string>(),
): Set<string> {
  for (const element of elements) {
    if (element.type === TYPE.argument) names.add(element.value);
    if (element.type === TYPE.plural || element.type === TYPE.select) {
      for (const option of Object.values(element.options))
        collectPrintedArguments(option.value, names);
    }
    if (element.type === TYPE.tag) collectPrintedArguments(element.children, names);
  }
  return names;
}

/** A compiled message and the arguments it prints as text. */
interface CompiledMessage {
  readonly format: IntlMessageFormat;
  readonly printed: ReadonlySet<string>;
}

/**
 * Creates a translator for one language and catalog. Messages are compiled once and cached;
 * numbers inside messages use Western digits. Never throws: a missing or broken message
 * returns its key and is reported to `onError`.
 *
 * @param locale - The language.
 * @param catalog - Its messages (the shared ones, an app's own, or both merged).
 * @param options - Isolation, error reporting and region.
 * @returns The translate function.
 * @see wrapBidiIsolate - applied to text arguments that are printed.
 * @see toIntlLocale - the locale used for numbers and dates in messages.
 * @see compileMessageCatalog - the precompiled form a catalog may take.
 * @see readNumberFormat - with readDateTimeFormat and readPluralRules, the formatters shared by all messages.
 */
export function createTranslator<C extends MessageCatalog>(
  locale: SupportedLocale,
  catalog: C,
  options: TranslatorOptions = {},
): Translator<C> {
  const { isolateArguments = true, onError: reportError, region } = options;
  const intlLocale = toIntlLocale(locale, region);
  const compiled = new Map<string, CompiledMessage>();
  return (key, values) => {
    // A string, or its syntax tree when the build precompiled the catalog.
    const source = catalog[key] as string | MessageFormatElement[] | undefined;
    if (source === undefined) {
      reportError?.({ key, reason: 'missing' });
      return key;
    }
    try {
      let message = compiled.get(key);
      if (!message) {
        const format = new IntlMessageFormat(source, intlLocale, undefined, {
          formatters: SHARED_MESSAGE_FORMATTERS,
        });
        message = { format, printed: collectPrintedArguments(format.getAst()) };
        compiled.set(key, message);
      }
      const { format, printed } = message;
      const prepared =
        values && isolateArguments
          ? Object.fromEntries(
              Object.entries(values).map(([name, value]) => [
                name,
                typeof value === 'string' && printed.has(name) ? wrapBidiIsolate(value) : value,
              ]),
            )
          : values;
      return String(format.format(prepared));
    } catch (cause) {
      reportError?.({ key, reason: 'format', cause });
      return key;
    }
  };
}
