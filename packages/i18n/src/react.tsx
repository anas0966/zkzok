/**
 * React binding of @zkzok/i18n: a provider holding the language and a hook to translate and
 * format. Import from `@zkzok/i18n/react`; the core has no React dependency.
 * @module i18n
 */
import {
  useCallback,
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { applyDocumentLocale } from './document.ts';
import { formatCurrency, formatDate, formatList, formatNumber } from './format.ts';
import { getTextDirection, type SupportedLocale } from './locales.ts';
import {
  createTranslator,
  type MessageCatalog,
  type TranslationError,
  type Translator,
} from './translator.ts';

/** What `useI18n` returns. */
export interface I18nValue<C extends MessageCatalog = MessageCatalog> {
  /** Current language. */
  readonly locale: SupportedLocale;
  /** Its direction. */
  readonly dir: 'rtl' | 'ltr';
  /** Switches the language; the page re-renders and `<html>` is updated. */
  readonly setLocale: (locale: SupportedLocale) => void;
  /** Translates a key of the current catalog. */
  readonly t: Translator<C>;
  /** `formatNumber` bound to the current language and region. */
  readonly formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  /** `formatCurrency` bound to the current language and region. */
  readonly formatCurrency: (amount: number, currency: string) => string;
  /** `formatDate` bound to the current language and region. */
  readonly formatDate: (date: Date, options?: Intl.DateTimeFormatOptions) => string;
  /** `formatList` bound to the current language. */
  readonly formatList: (items: readonly string[], options?: Intl.ListFormatOptions) => string;
}

/** The value for the nearest provider; null outside one. */
const I18nContext = createContext<I18nValue | null>(null);

/** Props of `I18nProvider`. */
export interface I18nProviderProps<C extends MessageCatalog> {
  /** Language at start (from the URL, the user's setting or `resolveLocale`). */
  readonly initialLocale: SupportedLocale;
  /**
   * The catalogs at hand, all with the same keys (check with `compareCatalogs`). The start
   * language's must be there; the others may come from `loadCatalog`.
   */
  readonly catalogs: Readonly<Partial<Record<SupportedLocale, C>>>;
  /**
   * Fetches a language's catalog the first time someone switches to it, so an app ships
   * only the language in use (P1-11). The switch happens once it has arrived; a failure
   * keeps the current language.
   */
  readonly loadCatalog?: (locale: SupportedLocale) => Promise<C>;
  /** Store or customer country for formatting, e.g. `SA`. */
  readonly region?: string;
  /** Set `lang`/`dir` on `<html>` when the language changes (default true). */
  readonly applyToDocument?: boolean;
  /** Reports missing or broken messages. */
  readonly onError?: (error: TranslationError) => void;
  /** The app. */
  readonly children: ReactNode;
}

/**
 * Holds the current language and gives the tree a translator and formatters for it.
 *
 * @param props - Starting language, catalogs (and how to load the others), region and options.
 * @returns The provider.
 * @see useI18n - reads it.
 * @see createTranslator - builds the translator.
 * @see applyDocumentLocale - updates `<html>`.
 */
export function I18nProvider<C extends MessageCatalog>({
  initialLocale,
  catalogs,
  loadCatalog,
  region,
  applyToDocument = true,
  onError,
  children,
}: I18nProviderProps<C>): React.JSX.Element {
  const [locale, setLocale] = useState(initialLocale);
  const [loaded, setLoaded] = useState(catalogs);
  // Switches at once when the catalog is at hand, otherwise after loading it.
  const chooseLocale = useCallback(
    (next: SupportedLocale) => {
      if (loaded[next] || !loadCatalog) {
        setLocale(next);
        return;
      }
      loadCatalog(next).then(
        (catalog) => {
          setLoaded((current) => ({ ...current, [next]: catalog }));
          setLocale(next);
        },
        () => undefined,
      );
    },
    [loaded, loadCatalog],
  );
  useLayoutEffect(() => {
    if (applyToDocument) applyDocumentLocale(locale);
  }, [locale, applyToDocument]);
  const value = useMemo<I18nValue<C>>(
    () => ({
      locale,
      dir: getTextDirection(locale),
      setLocale: chooseLocale,
      t: createTranslator(locale, loaded[locale] ?? ({} as C), {
        ...(region === undefined ? {} : { region }),
        ...(onError ? { onError } : {}),
      }),
      formatNumber: (n, options) => formatNumber(locale, n, options, region),
      formatCurrency: (amount, currency) => formatCurrency(locale, amount, currency, region),
      formatDate: (date, options) => formatDate(locale, date, options, region),
      formatList: (items, options) => formatList(locale, items, options),
    }),
    [locale, loaded, chooseLocale, region, onError],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Returns the language, translator and formatters of the nearest `I18nProvider`.
 * Pass the catalog type for typed keys: `useI18n<typeof en>()`.
 *
 * @returns The i18n value.
 * @throws Error when there is no `I18nProvider` above.
 * @see I18nProvider - provides it.
 */
export function useI18n<C extends MessageCatalog = MessageCatalog>(): I18nValue<C> {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside an I18nProvider.');
  return value as unknown as I18nValue<C>;
}
