/**
 * The platform admin's entry (P5-04): the language from `?locale=` or the browser, the theme
 * from the system, applied before the first render.
 * @module platform-admin
 */
import { applyDocumentLocale } from '@zkzok/i18n/document';
import { parseAcceptLanguage, resolveLocale } from '@zkzok/i18n/locales';
import { applyColorTheme, readPreferredColorTheme } from '@zkzok/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PlatformApp } from './platform-app.tsx';
import { loadPlatformCatalog } from './platform-messages.ts';
import './styles.css';

const requested = new URLSearchParams(location.search).get('locale');
const locale = resolveLocale(
  requested ? [requested] : parseAcceptLanguage(navigator.languages.join(',')),
);
applyDocumentLocale(locale);
applyColorTheme(readPreferredColorTheme());
void loadPlatformCatalog(locale).then((catalog) => {
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <PlatformApp initialLocale={locale} initialCatalog={catalog} />
    </StrictMode>,
  );
});
