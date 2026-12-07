/**
 * Gallery entry: language from `?locale=` (Arabic by default) or the switch, theme from the
 * browser or the switch, and every design-system component.
 * @module ui-gallery
 */
import { applyDocumentLocale, resolveLocale, type SupportedLocale } from '@zkzok/i18n';
import { I18nProvider, useI18n } from '@zkzok/i18n/react';
import { Direction } from 'radix-ui';
import { StrictMode, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastProvider, TooltipProvider } from '../src/index.ts';
import { Gallery } from './gallery.tsx';
import { GALLERY_CATALOGS } from './messages.ts';
import './gallery.css';

/** Colour theme of the gallery. */
type GalleryTheme = 'light' | 'dark';

/**
 * Sets `data-theme` on `<html>`, which switches the design tokens to dark or light.
 *
 * @param theme - The colour theme.
 * @returns Nothing.
 */
export function applyGalleryTheme(theme: GalleryTheme): void {
  document.documentElement.dataset['theme'] = theme;
}

/**
 * Passes the current language direction to Radix, so its keyboard navigation and
 * placement follow it.
 *
 * @param props - The tree to wrap.
 * @returns The tree inside Radix's direction provider.
 */
function RadixDirection({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const { dir } = useI18n();
  return <Direction.Provider dir={dir}>{children}</Direction.Provider>;
}

/** Props of `GalleryApp`. */
interface GalleryAppProps {
  /** Language at start, already applied to `<html>`. */
  readonly initialLocale: SupportedLocale;
  /** Theme at start, already applied to `<html>`. */
  readonly initialTheme: GalleryTheme;
}

/**
 * The gallery with its providers and theme switch; the language switch lives in the
 * gallery header through `useI18n`.
 *
 * @param props - Starting language and theme.
 * @returns The gallery wrapped in its providers.
 */
function GalleryApp({ initialLocale, initialTheme }: GalleryAppProps): React.JSX.Element {
  const [theme, setTheme] = useState(initialTheme);
  useLayoutEffect(() => {
    applyGalleryTheme(theme);
  }, [theme]);
  return (
    <I18nProvider initialLocale={initialLocale} catalogs={GALLERY_CATALOGS}>
      <RadixDirection>
        <TooltipProvider delayDuration={200}>
          <ToastProvider>
            <Gallery
              darkTheme={theme === 'dark'}
              onToggleTheme={(dark) => {
                setTheme(dark ? 'dark' : 'light');
              }}
            />
          </ToastProvider>
        </TooltipProvider>
      </RadixDirection>
    </I18nProvider>
  );
}

// Start from `?locale=` and `prefers-color-scheme` (what the Playwright matrix sets), applied
// before the first render so direction-dependent transitions do not animate on load.
const requested = new URLSearchParams(location.search).get('locale');
const initialLocale = resolveLocale(requested ? [requested] : []);
const initialTheme: GalleryTheme = matchMedia('(prefers-color-scheme: dark)').matches
  ? 'dark'
  : 'light';
applyDocumentLocale(initialLocale);
applyGalleryTheme(initialTheme);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <GalleryApp initialLocale={initialLocale} initialTheme={initialTheme} />
    </StrictMode>,
  );
}
