/**
 * Gallery entry: reads the language from `?locale=`, the theme from the browser, and renders
 * every design-system component.
 * @module ui-gallery
 */
import { Direction } from 'radix-ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, TooltipProvider } from '../src/index.ts';
import { GALLERY_COPY, GALLERY_LOCALES, type GalleryLocale } from './copy.ts';
import { Gallery } from './gallery.tsx';
import './gallery.css';

/**
 * Reads the gallery language from the `locale` query parameter; English when absent or unknown.
 *
 * @param search - The URL query string, e.g. `?locale=ar`.
 * @returns The language to show.
 */
export function readGalleryLocale(search: string): GalleryLocale {
  const value = new URLSearchParams(search).get('locale');
  return GALLERY_LOCALES.find((locale) => locale === value) ?? 'en';
}

/**
 * Sets `lang`, `dir` and `data-theme` on `<html>`; the theme follows `prefers-color-scheme`
 * and updates when it changes.
 *
 * @param locale - The gallery language.
 * @returns The text direction that was applied.
 */
export function applyDocumentSettings(locale: GalleryLocale): 'rtl' | 'ltr' {
  const html = document.documentElement;
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  html.lang = locale;
  html.dir = dir;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const syncTheme = (): void => {
    html.dataset['theme'] = dark.matches ? 'dark' : 'light';
  };
  syncTheme();
  dark.addEventListener('change', syncTheme);
  return dir;
}

const locale = readGalleryLocale(location.search);
const dir = applyDocumentSettings(locale);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Direction.Provider dir={dir}>
        <TooltipProvider delayDuration={200}>
          <ToastProvider>
            <Gallery copy={GALLERY_COPY[locale]} />
          </ToastProvider>
        </TooltipProvider>
      </Direction.Provider>
    </StrictMode>,
  );
}
