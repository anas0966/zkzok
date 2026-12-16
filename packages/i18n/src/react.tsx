/**
 * React binding of @zkzok/i18n: a provider holding the language and a hook to translate and
 * format. Import from `@zkzok/i18n/react`; the core has no React dependency.
 * @module i18n
 */
import {
  useCallback,
  createContext,
  useContext,
  useEffect,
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
  type TranslatorOptions,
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

/** What the context holds: the public value plus what `I18nScope` needs to extend it. */
interface I18nState extends I18nValue {
  /** The messages behind `t`. */
  readonly catalog: MessageCatalog;
  /** The options `t` was built with. */
  readonly translatorOptions: TranslatorOptions;
}

/** The value for the nearest provider or scope; null outside one. */
const I18nContext = createContext<I18nState | null>(null);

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
  const value = useMemo<I18nState>(() => {
    const catalog = loaded[locale] ?? {};
    const translatorOptions: TranslatorOptions = {
      ...(region === undefined ? {} : { region }),
      ...(onError ? { onError } : {}),
    };
    return {
      locale,
      dir: getTextDirection(locale),
      setLocale: chooseLocale,
      catalog,
      translatorOptions,
      t: createTranslator(locale, catalog, translatorOptions),
      formatNumber: (n, options) => formatNumber(locale, n, options, region),
      formatCurrency: (amount, currency) => formatCurrency(locale, amount, currency, region),
      formatDate: (date, options) => formatDate(locale, date, options, region),
      formatList: (items, options) => formatList(locale, items, options),
    };
  }, [locale, loaded, chooseLocale, region, onError]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** How a scope fetches one language's messages. */
type ScopeCatalogLoader = (locale: SupportedLocale) => Promise<MessageCatalog>;

/**
 * Scope catalogs being fetched or fetched, by loader and language, shared by every scope that
 * uses the same loader: a section loads its messages once, and a route can start them early
 * (`loadScopeCatalog`) so they arrive with its code instead of after it (P2-13).
 */
const SCOPE_CATALOG_REQUESTS = new WeakMap<
  ScopeCatalogLoader,
  Map<SupportedLocale, Promise<MessageCatalog>>
>();

/** The scope catalogs that have arrived, for a scope to show them without waiting a render. */
const SCOPE_CATALOGS_LOADED = new WeakMap<
  ScopeCatalogLoader,
  Map<SupportedLocale, MessageCatalog>
>();

/**
 * Starts fetching a section's messages in one language, once: later calls, and the scopes
 * that use the same loader, share the result. A failed fetch is forgotten, so the next call
 * tries again.
 *
 * @param loadCatalog - The section's loader (the same function its `I18nScope` is given).
 * @param locale - The language.
 * @returns The catalog.
 * @see I18nScope - which reads what this has fetched.
 */
export function loadScopeCatalog(
  loadCatalog: ScopeCatalogLoader,
  locale: SupportedLocale,
): Promise<MessageCatalog> {
  const requests =
    SCOPE_CATALOG_REQUESTS.get(loadCatalog) ?? new Map<SupportedLocale, Promise<MessageCatalog>>();
  SCOPE_CATALOG_REQUESTS.set(loadCatalog, requests);
  const existing = requests.get(locale);
  if (existing) return existing;
  const request = loadCatalog(locale).then(
    (catalog) => {
      const loaded =
        SCOPE_CATALOGS_LOADED.get(loadCatalog) ?? new Map<SupportedLocale, MessageCatalog>();
      loaded.set(locale, catalog);
      SCOPE_CATALOGS_LOADED.set(loadCatalog, loaded);
      return catalog;
    },
    (error: unknown) => {
      requests.delete(locale);
      throw error;
    },
  );
  requests.set(locale, request);
  return request;
}

/** Props of `I18nScope`. */
export interface I18nScopeProps {
  /**
   * Fetches one language's messages for this part of the app (a section's own catalog,
   * loaded with its route so the first page stays small). Called once per language.
   */
  readonly loadCatalog: (locale: SupportedLocale) => Promise<MessageCatalog>;
  /** Shown until the first catalog has arrived. */
  readonly fallback?: ReactNode;
  /** Called when a catalog fails to load (the part keeps its previous language, if any). */
  readonly onLoadError?: (error: unknown) => void;
  /** The part of the app that uses these messages. */
  readonly children: ReactNode;
}

/**
 * Adds a section's messages to the translator for the tree inside it. On a language switch
 * the section keeps its previous language until its catalog for the new one has arrived, so
 * the tree stays mounted (unsaved form state survives).
 *
 * @param props - How to load the section's catalogs, and what to show before the first.
 * @returns The scope.
 * @throws Error outside an `I18nProvider`.
 * @see I18nProvider - the app-wide catalogs it extends.
 * @see loadScopeCatalog - the shared fetch.
 */
export function I18nScope({
  loadCatalog,
  fallback = null,
  onLoadError,
  children,
}: I18nScopeProps): React.JSX.Element {
  const parent = useI18nState();
  // A catalog already fetched (by an earlier scope or a route's preload) shows at once.
  const [sections, setSections] = useState<Partial<Record<SupportedLocale, MessageCatalog>>>(() => {
    const ready = SCOPE_CATALOGS_LOADED.get(loadCatalog)?.get(parent.locale);
    return ready ? { [parent.locale]: ready } : {};
  });
  const [shown, setShown] = useState<I18nState | null>(null);
  const section = sections[parent.locale];
  useEffect(() => {
    if (section) return;
    let current = true;
    loadScopeCatalog(loadCatalog, parent.locale).then(
      (catalog) => {
        if (current) setSections((loaded) => ({ ...loaded, [parent.locale]: catalog }));
      },
      (error: unknown) => onLoadError?.(error),
    );
    return () => {
      current = false;
    };
  }, [section, parent.locale, loadCatalog, onLoadError]);
  const merged = useMemo<I18nState | null>(() => {
    if (!section) return null;
    const catalog = { ...parent.catalog, ...section };
    return {
      ...parent,
      catalog,
      t: createTranslator(parent.locale, catalog, parent.translatorOptions),
    };
  }, [parent, section]);
  // Remembers the last complete value, to keep showing while the next language loads.
  useEffect(() => {
    if (merged) setShown(merged);
  }, [merged]);
  const value = merged ?? shown;
  if (!value) return <>{fallback}</>;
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
  return useI18nState() as unknown as I18nValue<C>;
}

/**
 * Reads the nearest provider's or scope's state.
 *
 * @returns The state.
 * @throws Error outside an `I18nProvider`.
 */
function useI18nState(): I18nState {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside an I18nProvider.');
  return value;
}
