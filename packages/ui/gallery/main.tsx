/**
 * Gallery entry: language from `?locale=` (Arabic by default) or the switch, theme from the
 * browser or the switch, and every design-system component.
 * @module ui-gallery
 */
import { resolveLocale, type SupportedLocale } from '@zkzok/i18n';
import { applyDocumentLocale } from '@zkzok/i18n/document';
import { I18nProvider, useI18n } from '@zkzok/i18n/react';
import { StrictMode, useLayoutEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import {
  applyColorTheme,
  readPreferredColorTheme,
  ToastProvider,
  UiProviders,
  type ColorTheme,
} from '../src/index.ts';
import { Gallery } from './gallery.tsx';
import { GALLERY_CATALOGS, type GalleryCatalog } from './messages.ts';
import './gallery.css';

/**
 * Gives the gallery the shared UI providers, in the current language's direction, and a toast
 * viewport for its sample toast (the queue loads Radix Toast only with the first toast, P4-01).
 *
 * @param props - The tree to wrap.
 * @returns The tree inside `UiProviders` and `ToastProvider`.
 */
function GalleryProviders({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const { dir, t } = useI18n<GalleryCatalog>();
  return (
    <UiProviders dir={dir} closeLabel={t('common.close')}>
      <ToastProvider>{children}</ToastProvider>
    </UiProviders>
  );
}

/** Props of `GalleryApp`. */
interface GalleryAppProps {
  /** Language at start, already applied to `<html>`. */
  readonly initialLocale: SupportedLocale;
  /** Theme at start, already applied to `<html>`. */
  readonly initialTheme: ColorTheme;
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
    applyColorTheme(theme);
  }, [theme]);
  return (
    <I18nProvider initialLocale={initialLocale} catalogs={GALLERY_CATALOGS}>
      <GalleryProviders>
        <Gallery
          darkTheme={theme === 'dark'}
          onToggleTheme={(dark) => {
            setTheme(dark ? 'dark' : 'light');
          }}
        />
      </GalleryProviders>
    </I18nProvider>
  );
}

// Start from `?locale=` and `prefers-color-scheme` (what the Playwright matrix sets), applied
// before the first render so direction-dependent transitions do not animate on load.
const requested = new URLSearchParams(location.search).get('locale');
const initialLocale = resolveLocale(requested ? [requested] : []);
const initialTheme = readPreferredColorTheme();
applyDocumentLocale(initialLocale);
applyColorTheme(initialTheme);
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <GalleryApp initialLocale={initialLocale} initialTheme={initialTheme} />
    </StrictMode>,
  );
}
