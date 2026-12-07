/**
 * Admin entry: language from `?locale=` or the browser, theme from the system, applied
 * before the first render.
 * @module admin
 */
import { parseAcceptLanguage, resolveLocale } from '@zkzok/i18n';
import { applyDocumentLocale } from '@zkzok/i18n/document';
import { applyColorTheme, readPreferredColorTheme } from '@zkzok/ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminApp } from './app.tsx';
import './styles.css';

const requested = new URLSearchParams(location.search).get('locale');
const initialLocale = resolveLocale(
  requested ? [requested] : parseAcceptLanguage(navigator.languages.join(',')),
);
applyDocumentLocale(initialLocale);
applyColorTheme(readPreferredColorTheme());
const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <AdminApp initialLocale={initialLocale} />
    </StrictMode>,
  );
}
