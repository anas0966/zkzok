/**
 * Routes of the admin (TanStack Router, routes in code): guest screens under `_guest`
 * (signed-in users are sent home), everything else under `_app` (guests are sent to sign in).
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  type RouterHistory,
} from '@tanstack/react-router';
import {
  AuthLayout,
  ForgotPasswordPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
  VerifyEmailPage,
} from './auth-pages.tsx';
import { CustomersPage, HomePage, OrdersPage, ProductsPage, SettingsPage } from './pages.tsx';
import { ProfilePage } from './profile-page.tsx';
import { RolesPage } from './roles-page.tsx';
import { readResetPasswordSearch, readSignInSearch, readVerifyEmailSearch } from './search.ts';
import { readCachedSession, readCachedStores } from './session.ts';
import {
  NewStoreDetailsPage,
  SetupLayout,
  StoreDetailsPage,
  StoreMarketsPage,
  StorePlanPage,
  StoreReadyPage,
} from './setup-pages.tsx';
import { AdminShell } from './shell.tsx';
import { TwoFactorChallengePage, TwoFactorSetupPage } from './two-factor-pages.tsx';

/** What every route can reach. */
interface AdminRouterContext {
  readonly queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<AdminRouterContext>()({ component: Outlet });

/** Guest screens; a signed-in user goes to the home page. */
const guestRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_guest',
  component: AuthLayout,
  beforeLoad: async ({ context }) => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    if (await readCachedSession(context.queryClient)) throw redirect({ to: '/' });
  },
});

/** The signed-in admin; a guest goes to sign in and comes back afterwards. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  component: AdminShell,
  beforeLoad: async ({ context, location }) => {
    const user = await readCachedSession(context.queryClient);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    if (!user) throw redirect({ to: '/sign-in', search: { redirect: location.href } });
    // A person without a store starts with the setup wizard (screen 03).
    const stores = await readCachedStores(context.queryClient);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    if (stores?.length === 0) throw redirect({ to: '/setup' });
    return { user };
  },
});

/** The setup wizard (screens 03–06): signed in, full screen, outside the admin shell. */
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_setup',
  component: SetupLayout,
  beforeLoad: async ({ context, location }) => {
    const user = await readCachedSession(context.queryClient);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    if (!user) throw redirect({ to: '/sign-in', search: { redirect: location.href } });
  },
});

/**
 * Creates a wizard step for an existing store.
 *
 * @param path - The URL path (kept literal for typed links).
 * @param component - The step.
 * @returns The route.
 */
const createSetupStepRoute = <P extends string>(path: P, component: () => React.JSX.Element) =>
  createRoute({ getParentRoute: () => setupRoute, path, component });

/**
 * Creates a section route inside the signed-in admin.
 *
 * @param path - The URL path (kept literal for typed links).
 * @param component - The page.
 * @returns The route.
 */
const createPageRoute = <P extends string>(path: P, component: () => React.JSX.Element) =>
  createRoute({ getParentRoute: () => appRoute, path, component });

/** Every route of the admin. */
const routeTree = rootRoute.addChildren([
  guestRoute.addChildren([
    createRoute({
      getParentRoute: () => guestRoute,
      path: '/sign-in',
      component: SignInPage,
      validateSearch: readSignInSearch,
    }),
    createRoute({ getParentRoute: () => guestRoute, path: '/sign-up', component: SignUpPage }),
    createRoute({
      getParentRoute: () => guestRoute,
      path: '/two-factor',
      component: TwoFactorChallengePage,
      validateSearch: readSignInSearch,
    }),
    createRoute({
      getParentRoute: () => guestRoute,
      path: '/verify-email',
      component: VerifyEmailPage,
      validateSearch: readVerifyEmailSearch,
    }),
    createRoute({
      getParentRoute: () => guestRoute,
      path: '/forgot-password',
      component: ForgotPasswordPage,
    }),
    createRoute({
      getParentRoute: () => guestRoute,
      path: '/reset-password',
      component: ResetPasswordPage,
      validateSearch: readResetPasswordSearch,
    }),
  ]),
  setupRoute.addChildren([
    createRoute({
      getParentRoute: () => setupRoute,
      path: '/setup',
      component: NewStoreDetailsPage,
      // An unfinished store resumes at its step instead of starting another one.
      beforeLoad: async ({ context }: { context: AdminRouterContext }) => {
        const unfinished = (await readCachedStores(context.queryClient))?.find(
          (store) => store.setupStep !== 'done',
        );
        if (unfinished) {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
          throw redirect({
            to:
              unfinished.setupStep === 'plan' ? '/setup/$storeId/plan' : '/setup/$storeId/markets',
            params: { storeId: unfinished.id },
          });
        }
      },
    }),
    createSetupStepRoute('/setup/$storeId/details', StoreDetailsPage),
    createSetupStepRoute('/setup/$storeId/markets', StoreMarketsPage),
    createSetupStepRoute('/setup/$storeId/plan', StorePlanPage),
    createSetupStepRoute('/setup/$storeId/ready', StoreReadyPage),
  ]),
  appRoute.addChildren([
    createPageRoute('/', HomePage),
    createPageRoute('/orders', OrdersPage),
    createPageRoute('/products', ProductsPage),
    createPageRoute('/customers', CustomersPage),
    createPageRoute('/settings', SettingsPage),
    createPageRoute('/profile', ProfilePage),
    createPageRoute('/team/roles', RolesPage),
    createPageRoute('/team/roles/$roleId', RolesPage),
    createPageRoute('/profile/two-factor', TwoFactorSetupPage),
  ]),
]);

/**
 * Builds the router over the route tree.
 *
 * @param queryClient - Shared with the route guards.
 * @param history - Browser history when omitted; memory history in tests.
 * @returns The router.
 */
const buildRouter = (queryClient: QueryClient, history?: RouterHistory) =>
  createRouter({ routeTree, context: { queryClient }, ...(history ? { history } : {}) });

/** The admin router type, for typed links. */
export type AdminRouter = ReturnType<typeof buildRouter>;

/**
 * Creates the admin router: guest screens, the signed-in shell and its sections.
 *
 * @param queryClient - The app's query client, used by the session guards.
 * @param history - Browser history by default; memory history in tests.
 * @returns The router.
 * @see AdminShell - the signed-in layout.
 * @see AuthLayout - the guest layout.
 */
export function createAdminRouter(queryClient: QueryClient, history?: RouterHistory): AdminRouter {
  return buildRouter(queryClient, history);
}

declare module '@tanstack/react-router' {
  interface Register {
    router: AdminRouter;
  }
}
