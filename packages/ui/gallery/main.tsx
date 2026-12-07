/**
 * Gallery entry: language from `?locale=` or the switch, theme from the browser or the switch,
 * and every design-system component.
 * @module ui-gallery
 */
import { Direction } from 'radix-ui';
import { StrictMode, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, TooltipProvider } from '../src/index.ts';
import { GALLERY_COPY, GALLERY_LOCALES, type GalleryLocale } from './copy.ts';
import { Gallery } from './gallery.tsx';
import './gallery.css';

/**
 * Reads the gallery language from the `locale` query parameter; Arabic (the main market) when
 * absent or unknown.
 *
 * @param search - The URL query string, e.g. `?locale=ar`.
 * @returns The language to show.
 */
export function readGalleryLocale(search: string): GalleryLocale {
  const value = new URLSearchParams(search).get('locale');
  return GALLERY_LOCALES.find((locale) => locale === value) ?? 'ar';
}

/** Colour theme of the gallery. */
type GalleryTheme = 'light' | 'dark';

/**
 * Sets `lang`, `dir` and `data-theme` on `<html>`.
 *
 * @param locale - The gallery language.
 * @param theme - The colour theme.
 * @returns The text direction that was applied.
 */
export function applyDocumentSettings(locale: GalleryLocale, theme: GalleryTheme): 'rtl' | 'ltr' {
  const html = document.documentElement;
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  html.lang = locale;
  html.dir = dir;
  html.dataset['theme'] = theme;
  return dir;
}

/** Props of `GalleryApp`. */
interface GalleryAppProps {
  /** Language at start. */
  readonly initialLocale: GalleryLocale;
  /** Theme at start. */
  readonly initialTheme: GalleryTheme;
}

/**
 * The gallery with its language and theme switches.
 *
 * @param props - Starting language and theme, already applied to `<html>`.
 * @returns The gallery wrapped in its providers.
 */
function GalleryApp({ initialLocale, initialTheme }: GalleryAppProps): React.JSX.Element {
  const [locale, setLocale] = useState(initialLocale);
  const [theme, setTheme] = useState(initialTheme);
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  useLayoutEffect(() => {
    applyDocumentSettings(locale, theme);
  }, [locale, theme]);
  return (
    <Direction.Provider dir={dir}>
      <TooltipProvider delayDuration={200}>
        <ToastProvider>
          <Gallery
            copy={GALLERY_COPY[locale]}
            darkTheme={theme === 'dark'}
            onToggleLocale={() => {
              setLocale(locale === 'ar' ? 'en' : 'ar');
            }}
            onToggleTheme={(dark) => {
              setTheme(dark ? 'dark' : 'light');
            }}
          />
        </ToastProvider>
      </TooltipProvider>
    </Direction.Provider>
  );
}

// Start from `?locale=` and `prefers-color-scheme` (what the Playwright matrix sets), applied
// before the first render so direction-dependent transitions do not animate on load.
const initialLocale = readGalleryLocale(location.search);
const initialTheme: GalleryTheme = matchMedia('(prefers-color-scheme: dark)').matches
  ? 'dark'
  : 'light';
applyDocumentSettings(initialLocale, initialTheme);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <GalleryApp initialLocale={initialLocale} initialTheme={initialTheme} />
    </StrictMode>,
  );
}
