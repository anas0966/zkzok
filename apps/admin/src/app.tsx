/**
 * The admin app: translations, UI providers, server-state cache and router.
 * @module admin
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, type RouterHistory } from '@tanstack/react-router';
import type { SupportedLocale } from '@zkzok/i18n';
import { I18nProvider, useI18n } from '@zkzok/i18n/react';
import { UiProviders } from '@zkzok/ui';
import { useState, type ReactNode } from 'react';
import { loadAdminCatalog, type AdminCatalog } from './messages.ts';
import { createAdminRouter, type AdminRouter } from './router.tsx';

/**
 * Gives the tree the shared UI providers in the current language's direction.
 *
 * @param props - The tree to wrap.
 * @returns The wrapped tree.
 */
function AdminUiProviders({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const { dir, t } = useI18n<AdminCatalog>();
  return (
    <UiProviders dir={dir} closeLabel={t('common.close')}>
      {children}
    </UiProviders>
  );
}

/** Props of `AdminApp`. */
export interface AdminAppProps {
  /** Language at start, already applied to `<html>`. */
  readonly initialLocale: SupportedLocale;
  /** That language's catalog, loaded before the first render (`loadAdminCatalog`). */
  readonly initialCatalog: AdminCatalog;
  /** History for the router; browser history when omitted. */
  readonly history?: RouterHistory;
  /** The server-state cache, when the entry already started reads with it; a new one otherwise. */
  readonly queryClient?: QueryClient;
  /**
   * The router, when the entry created it early (with `queryClient`) so the first screen's
   * code and reads start while the messages load; a new one otherwise.
   */
  readonly router?: AdminRouter;
}

/**
 * The whole admin app.
 *
 * @param props - Starting language and its catalog, and optional router history, cache and router.
 * @returns The app.
 * @see createAdminRouter - the routes.
 */
export function AdminApp({
  initialLocale,
  initialCatalog,
  history,
  queryClient: givenQueryClient,
  router: givenRouter,
}: AdminAppProps): React.JSX.Element {
  const [queryClient] = useState(() => givenQueryClient ?? new QueryClient());
  const [router] = useState(() => givenRouter ?? createAdminRouter(queryClient, history));
  return (
    <I18nProvider
      initialLocale={initialLocale}
      catalogs={{ [initialLocale]: initialCatalog }}
      loadCatalog={loadAdminCatalog}
    >
      <AdminUiProviders>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </AdminUiProviders>
    </I18nProvider>
  );
}
