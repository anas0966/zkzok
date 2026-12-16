/**
 * Admin entry: language from `?locale=` or the browser, theme from the system, applied
 * before the first render.
 * @module admin
 */
// First import: starts downloading the language's messages before the rest evaluates.
import { INITIAL_CATALOG, INITIAL_LOCALE } from './initial-catalog.ts';
import { applyDocumentLocale } from '@zkzok/i18n/document';
import { applyColorTheme, readPreferredColorTheme } from '@zkzok/ui';
import { QueryClient } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminApp } from './app.tsx';
import { createAdminRouter } from './router.tsx';
import { startSignedInReads } from './session.ts';
import './styles.css';

applyDocumentLocale(INITIAL_LOCALE);
applyColorTheme(readPreferredColorTheme());
// The session, stores and accounts leave now, with the messages, not after the first render.
const queryClient = new QueryClient();
startSignedInReads(queryClient, location.pathname);
// The router too: the first screen's code and reads start now, not once the messages arrive (P3-01).
const router = createAdminRouter(queryClient);
// No top-level await: it would make the bundler split the shared code into many small files.
void INITIAL_CATALOG.then((initialCatalog) => {
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <AdminApp
        initialLocale={INITIAL_LOCALE}
        initialCatalog={initialCatalog}
        queryClient={queryClient}
        router={router}
      />
    </StrictMode>,
  );
});
