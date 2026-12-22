/**
 * Renders a theme's pages (P3-04a): a page template (JSON) lists its sections in order, each
 * a Liquid file rendered with its settings; the header and footer groups frame them; the
 * layout wraps everything with the stylesheet inlined. Every value is escaped by the engine
 * (P3-02); only rendered sections and the layout's stylesheet go out raw.
 * @module storefront
 */
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { CURRENCY_MINOR_DIGITS, formatMinorAmount } from '@zkzok/core/stores/money';
import { createTranslator, type MessageCatalog } from '@zkzok/i18n';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import type { Liquid } from 'liquidjs';
import type { ThemePageName } from './routes.ts';
import { createThemeEngine } from './theme-engine.ts';

/** A section placed in a template, with its settings. */
interface ThemeSectionEntry {
  /** The section file (`sections/<type>.liquid`). */
  readonly type: string;
  readonly settings?: Readonly<Record<string, unknown>>;
}

/** A page template or a section group: its sections, and their order. */
interface ThemeTemplate {
  readonly sections: Readonly<Record<string, ThemeSectionEntry>>;
  readonly order: readonly string[];
}

/** A theme: its Liquid files, page templates, groups, messages and stylesheet. */
export interface Theme {
  readonly name: string;
  /** Liquid files by path with extension (`sections/header.liquid`). */
  readonly files: Readonly<Record<string, string>>;
  readonly templates: Readonly<Record<ThemePageName, ThemeTemplate>>;
  readonly groups: { readonly header: ThemeTemplate; readonly footer: ThemeTemplate };
  /** The theme's own texts (ICU), by language. */
  readonly locales: Readonly<Record<SupportedLocale, MessageCatalog>>;
  /** The whole stylesheet, inlined in every page. */
  readonly stylesheet: string;
  /** Its islands' built files by name (`islands.json`, ADR-0021). */
  readonly islands: Readonly<Record<string, { readonly file: string }>>;
}

/** An amount of money as the API sends it. */
interface ThemeMoney {
  readonly amountMinor: number;
  readonly currency: StoreCurrency;
}

/**
 * Tells whether a template value is an amount of money.
 *
 * @param value - The value.
 * @returns Whether it has a minor amount and a currency the platform knows.
 */
function isThemeMoney(value: unknown): value is ThemeMoney {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Partial<ThemeMoney>).amountMinor === 'number' &&
    Object.hasOwn(CURRENCY_MINOR_DIGITS, String((value as Partial<ThemeMoney>).currency))
  );
}

/** Engines by theme and language, built on first use and kept for the Worker's life. */
const THEME_ENGINES = new WeakMap<Theme, Map<SupportedLocale, Liquid>>();

/**
 * Returns the theme's engine for a language: its files, `t` from its messages, `money` in
 * that language's conventions, and `island` for its scripts (ADR-0021).
 *
 * @param theme - The theme.
 * @param locale - The page's language.
 * @returns The engine.
 * @see createThemeEngine - the safe engine.
 * @see formatMinorAmount - the money format.
 */
function readThemeEngine(theme: Theme, locale: SupportedLocale): Liquid {
  let engines = THEME_ENGINES.get(theme);
  if (!engines) {
    engines = new Map();
    THEME_ENGINES.set(theme, engines);
  }
  let engine = engines.get(locale);
  if (!engine) {
    const t = createTranslator(locale, theme.locales[locale]);
    engine = createThemeEngine({
      templates: theme.files,
      translate: (key, values) => t(key, values),
      filters: {
        money: (value) =>
          isThemeMoney(value) ? formatMinorAmount(locale, value.amountMinor, value.currency) : '',
        // An island's address by name (P3-05a); an unknown name gives none, so no script loads.
        island: (value) => {
          const entry = theme.islands[String(value)];
          return entry ? `/islands/${entry.file}` : '';
        },
      },
    });
    engines.set(locale, engine);
  }
  return engine;
}

/**
 * Translates one of the theme's texts outside a template (the page title, for example).
 *
 * @param theme - The theme.
 * @param locale - The language.
 * @param key - The message key.
 * @param values - Its values.
 * @returns The text.
 */
export function translateThemeText(
  theme: Theme,
  locale: SupportedLocale,
  key: string,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return createTranslator(locale, theme.locales[locale])(key, values);
}

/** What every page's templates read; each page adds its own objects. */
export interface ThemeContext extends Readonly<Record<string, unknown>> {
  readonly request: {
    readonly locale: SupportedLocale;
    readonly dir: 'rtl' | 'ltr';
    /** The path without its language prefix. */
    readonly path?: string;
    /** The current year, for the footer. */
    readonly year?: number;
  };
}

/**
 * The objects every template and snippet of a page sees (`shop`, `request`, `routes`, the
 * theme's settings, and whether it is a preview): Liquid's `render` gives a snippet only what it is passed, so these
 * are the render's globals, as a theme expects of its global objects.
 *
 * @param context - The page's objects.
 * @returns The globals.
 */
function readPageGlobals(context: ThemeContext): Readonly<Record<string, unknown>> {
  const { shop, request, routes, theme_settings: settings, theme_preview: preview } = context;
  // `theme_preview`: snippets load images with CORS in a preview (P3-12, ADR-0022).
  return { shop, request, routes, theme_settings: settings, theme_preview: preview === true };
}

/**
 * Renders a template's sections in order, each with its id and settings.
 *
 * @param engine - The theme's engine.
 * @param template - The template or group.
 * @param context - The page's objects.
 * @returns The sections' HTML, joined.
 */
async function renderSections(
  engine: Liquid,
  template: ThemeTemplate,
  context: ThemeContext,
): Promise<string> {
  const parts = await Promise.all(
    template.order.flatMap((id) => {
      const entry = template.sections[id];
      return entry
        ? [
            engine.renderFile(
              `sections/${entry.type}`,
              { ...context, section: { id, settings: entry.settings ?? {} } },
              { globals: readPageGlobals(context) },
            ) as Promise<string>,
          ]
        : [];
    }),
  );
  return parts.join('');
}

/**
 * Renders one of the theme's pages: its template's sections inside the header and footer
 * groups and the layout.
 *
 * @param theme - The theme.
 * @param page - Which page template.
 * @param context - The page's objects (`shop`, `request`, `routes`, and the page's own).
 * @param accentStyle - The button colour's stylesheet (P3-04b), placed after the theme's.
 * @param framed - Whether the header and footer frame it (not the password page, P3-06d).
 * @returns The HTML document.
 * @see buildAccentStyle - the colour's stylesheet.
 * @see readThemeStyleHash - the stylesheet's fingerprint for the page's policy.
 */
export async function renderThemePage(
  theme: Theme,
  page: ThemePageName,
  context: ThemeContext,
  accentStyle: string | null = null,
  framed = true,
): Promise<string> {
  const engine = readThemeEngine(theme, context.request.locale);
  const empty = Promise.resolve('');
  const [header, main, footer] = await Promise.all([
    framed ? renderSections(engine, theme.groups.header, context) : empty,
    renderSections(engine, theme.templates[page], context),
    framed ? renderSections(engine, theme.groups.footer, context) : empty,
  ]);
  return String(
    await engine.renderFile(
      'layout/theme',
      {
        ...context,
        stylesheet: theme.stylesheet,
        accent_style: accentStyle,
        content_for_header: header,
        content_for_layout: main,
        content_for_footer: footer,
      },
      { globals: readPageGlobals(context) },
    ),
  );
}

/**
 * Renders one of the theme's sections alone, with no layout around it: a part of a page the
 * Worker answers to an island (the cart drawer, P4-04).
 *
 * @param theme - The theme.
 * @param type - The section's file under `sections/`.
 * @param context - Its objects.
 * @returns The section's HTML.
 * @see renderThemePage - a whole page.
 */
export async function renderThemeSection(
  theme: Theme,
  type: string,
  context: ThemeContext,
): Promise<string> {
  const engine = readThemeEngine(theme, context.request.locale);
  return renderSections(engine, { sections: { [type]: { type } }, order: [type] }, context);
}

/**
 * The fingerprint of an inline stylesheet, for the page's Content-Security-Policy
 * (`style-src 'sha256-…'`): the browser applies that exact text and nothing else inline.
 *
 * @param text - The `<style>` element's exact text.
 * @returns `sha256-<base64>`.
 * @see readThemeStyleHash - the theme's stylesheet, fingerprinted once.
 */
export async function hashInlineStyle(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

/** Stylesheet fingerprints by theme, computed once. */
const STYLE_HASHES = new WeakMap<Theme, Promise<string>>();

/**
 * The fingerprint of a theme's inline stylesheet, computed once per theme.
 *
 * @param theme - The theme.
 * @returns `sha256-<base64>`.
 * @see hashInlineStyle - the fingerprint.
 */
export function readThemeStyleHash(theme: Theme): Promise<string> {
  let hash = STYLE_HASHES.get(theme);
  if (!hash) {
    hash = hashInlineStyle(theme.stylesheet);
    STYLE_HASHES.set(theme, hash);
  }
  return hash;
}

/** A published button colour (P3-04b), as `readOnlineStore` gives it. */
export interface ThemeAccent {
  readonly color: string;
  readonly foreground: 'light' | 'dark';
}

/**
 * Builds the small stylesheet that colours the buttons with the merchant's colour, and their
 * text light or dark for contrast. The colour is checked again here, so nothing else can
 * reach CSS.
 *
 * @param accent - The published colour, or none.
 * @returns The stylesheet, or null when there is no (valid) colour.
 * @see hashInlineStyle - its fingerprint for the page's policy.
 */
export function buildAccentStyle(accent: ThemeAccent | null): string | null {
  if (!accent || !/^#[0-9a-f]{6}$/u.test(accent.color)) return null;
  const foreground = accent.foreground === 'light' ? 'var(--background)' : 'var(--foreground)';
  return `:root{--primary:${accent.color};--primary-foreground:${foreground}}`;
}
