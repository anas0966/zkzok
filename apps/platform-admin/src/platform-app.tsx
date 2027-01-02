/**
 * The platform admin app (P5-04, ADR-0029): translations, UI providers, the server-state
 * cache, the routes, and the shell that lets in only signed-in platform staff.
 * @module platform-admin
 */
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import {
  Link,
  Navigate,
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  useParams,
  useRouterState,
  type RouterHistory,
} from '@tanstack/react-router';
import type { SupportedLocale } from '@zkzok/i18n';
import { I18nProvider, useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  Button,
  EmptyState,
  SidebarItem,
  Skeleton,
  UiProviders,
  readInitials,
} from '@zkzok/ui';
import { useState, type ReactNode } from 'react';
import { AuditPage } from './audit-page.tsx';
import { DunningPage, PlansPage } from './billing-pages.tsx';
import { MerchantPage } from './merchant-page.tsx';
import { MerchantsPage } from './merchants-page.tsx';
import { PlatformRequestError, signOutStaff } from './platform-api.ts';
import type { PlatformViewer } from './platform-documents.ts';
import { loadPlatformCatalog, type PlatformCatalog } from './platform-messages.ts';
import { StaffViewerContext, useStaffViewerQuery } from './platform-parts.tsx';
import { ReviewPage } from './review-page.tsx';
import { StaffSignInPage } from './sign-in-page.tsx';

/**
 * The sign-out button: ends the session and goes back to the sign-in page.
 *
 * @returns The button.
 */
function SignOutButton(): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const queryClient = useQueryClient();
  return (
    <Button
      variant="ghost"
      className="justify-start"
      icon="logout"
      onClick={() => {
        void signOutStaff()
          .catch(() => undefined)
          .then(() => {
            queryClient.clear();
            location.assign('/sign-in');
          });
      }}
    >
      {t('platform.nav.signOut')}
    </Button>
  );
}

/**
 * The dark sidebar (126, 127, 138): the brand, the links, and the staff member with their role.
 *
 * @param props - The signed-in staff member.
 * @returns The sidebar.
 */
function PlatformSidebar({ viewer }: { readonly viewer: PlatformViewer }): React.JSX.Element {
  const { t, locale, setLocale } = useI18n<PlatformCatalog>();
  const path = useRouterState({ select: (state) => state.location.pathname });
  return (
    <aside
      data-theme="dark"
      className="flex shrink-0 flex-col gap-4 bg-sidebar p-3 text-foreground md:w-64"
    >
      <div className="flex items-center gap-2 px-2 py-1">
        <span className="text-lg font-semibold">{t('platform.brand')}</span>
        <span className="rounded-md border border-destructive-border bg-destructive-subtle px-1.5 text-xs text-destructive">
          {t('platform.badge')}
        </span>
      </div>
      <nav aria-label={t('platform.nav.label')} className="flex flex-col gap-1">
        <SidebarItem
          icon="store"
          asChild
          active={
            path === '/merchants' || path.startsWith('/merchants/') || path.startsWith('/stores/')
          }
        >
          <Link to="/merchants">{t('platform.nav.merchants')}</Link>
        </SidebarItem>
        <SidebarItem icon="receipt" asChild active={path.startsWith('/billing/')}>
          <Link to="/billing/plans">{t('platform.nav.billing')}</Link>
        </SidebarItem>
        <SidebarItem icon="eye" asChild active={path === '/audit'}>
          <Link to="/audit">{t('platform.nav.audit')}</Link>
        </SidebarItem>
      </nav>
      <div className="mt-auto flex flex-col gap-2">
        <Button
          variant="ghost"
          onClick={() => {
            setLocale(locale === 'ar' ? 'en' : 'ar');
          }}
        >
          {t('platform.nav.switchLanguage')}
        </Button>
        <SignOutButton />
        <div className="flex items-center gap-2 px-2">
          <Avatar initials={readInitials(viewer.name)} />
          <div className="flex flex-col">
            <span className="text-sm font-medium">{viewer.name}</span>
            <span className="text-xs text-muted-foreground">
              {t(`platform.role.${viewer.role}`)}
            </span>
          </div>
        </div>
      </div>
    </aside>
  );
}

/**
 * The shell: lets in signed-in platform staff only. No session goes to the sign-in page; a
 * session that is not staff sees "no access".
 *
 * @returns The shell around the current screen.
 */
function PlatformShell(): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const viewer = useStaffViewerQuery();
  if (viewer.isPending) return <Skeleton className="m-6 h-40" />;
  if (viewer.isError) {
    const code = viewer.error instanceof PlatformRequestError ? viewer.error.code : '';
    if (code === 'UNAUTHENTICATED') return <Navigate to="/sign-in" />;
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <EmptyState
          icon="lock"
          title={t(code === 'FORBIDDEN' ? 'platform.noAccess.title' : 'platform.error.generic')}
          description={code === 'FORBIDDEN' ? t('platform.noAccess.description') : undefined}
          actions={<SignOutButton />}
        />
      </main>
    );
  }
  return (
    <StaffViewerContext.Provider value={viewer.data}>
      {/* The sidebar above the page on a narrow screen (P5-16), beside it from a tablet on. */}
      <div className="flex min-h-screen flex-col md:flex-row">
        <PlatformSidebar viewer={viewer.data} />
        <main className="flex min-w-0 flex-1 flex-col gap-6 p-6">
          <Outlet />
        </main>
      </div>
    </StaffViewerContext.Provider>
  );
}

const rootRoute = createRootRoute({ component: Outlet });
const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  component: StaffSignInPage,
});
const staffRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'staff',
  component: PlatformShell,
});
const homeRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/',
  component: () => <Navigate to="/merchants" />,
});
const merchantsRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/merchants',
  component: MerchantsPage,
});
const merchantRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/merchants/$accountId',
  component: MerchantRoute,
});
const reviewRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/stores/$storeId/review',
  component: ReviewRoute,
});
// Plans & billing (P5-12): the plans (130) and the failed payments (131).
const plansRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/billing/plans',
  component: PlansPage,
});
const dunningRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/billing/dunning',
  component: DunningPage,
});
const auditRoute = createRoute({
  getParentRoute: () => staffRoute,
  path: '/audit',
  component: AuditPage,
});

/**
 * Reads one parameter of the current path (the router's loose read is untyped).
 *
 * @param params - The path's parameters.
 * @param name - The parameter.
 * @returns Its value, or an empty string.
 */
export function readPlatformPathParam(params: unknown, name: string): string {
  const value =
    typeof params === 'object' && params !== null
      ? (params as Record<string, unknown>)[name]
      : undefined;
  return typeof value === 'string' ? value : '';
}

/**
 * Screen 127 at its route, with the account from the path.
 *
 * @returns The screen.
 */
function MerchantRoute(): React.JSX.Element {
  return (
    <MerchantPage
      accountId={readPlatformPathParam(useParams({ strict: false }) as unknown, 'accountId')}
    />
  );
}

/**
 * Screen 127b at its route, with the store from the path.
 *
 * @returns The screen.
 */
function ReviewRoute(): React.JSX.Element {
  return (
    <ReviewPage
      storeId={readPlatformPathParam(useParams({ strict: false }) as unknown, 'storeId')}
    />
  );
}

/**
 * Creates the platform admin's router.
 *
 * @param history - History for the router; browser history when omitted.
 * @returns The router.
 */
export function createPlatformRouter(history?: RouterHistory): ReturnType<typeof createRouter> {
  return createRouter({
    routeTree: rootRoute.addChildren([
      signInRoute,
      staffRoute.addChildren([
        homeRoute,
        merchantsRoute,
        merchantRoute,
        reviewRoute,
        plansRoute,
        dunningRoute,
        auditRoute,
      ]),
    ]),
    ...(history ? { history } : {}),
  });
}

/**
 * Gives the tree the shared UI providers in the current language's direction.
 *
 * @param props - The tree to wrap.
 * @returns The wrapped tree.
 */
function PlatformUiProviders({ children }: { readonly children: ReactNode }): React.JSX.Element {
  const { dir, t } = useI18n<PlatformCatalog>();
  return (
    <UiProviders dir={dir} closeLabel={t('platform.common.close')}>
      {children}
    </UiProviders>
  );
}

/** Props of `PlatformApp`. */
export interface PlatformAppProps {
  /** Language at start, already applied to `<html>`. */
  readonly initialLocale: SupportedLocale;
  /** That language's catalog. */
  readonly initialCatalog: PlatformCatalog;
  /** History for the router; browser history when omitted (tests pass memory history). */
  readonly history?: RouterHistory;
}

/**
 * The whole platform admin app.
 *
 * @param props - The starting language, its catalog, and an optional history.
 * @returns The app.
 * @see createPlatformRouter - the routes.
 */
export function PlatformApp({
  initialLocale,
  initialCatalog,
  history,
}: PlatformAppProps): React.JSX.Element {
  // A refusal (`FORBIDDEN`, `NOT_FOUND`…) is an answer: only network failures are tried again.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (count, error) =>
              count < 2 && error instanceof PlatformRequestError && error.code === 'NETWORK',
          },
        },
      }),
  );
  const [router] = useState(() => createPlatformRouter(history));
  return (
    <I18nProvider
      initialLocale={initialLocale}
      catalogs={{ [initialLocale]: initialCatalog }}
      loadCatalog={loadPlatformCatalog}
    >
      <PlatformUiProviders>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </PlatformUiProviders>
    </I18nProvider>
  );
}
