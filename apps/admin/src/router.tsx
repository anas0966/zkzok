/**
 * Routes of the admin (TanStack Router, routes in code).
 * @module admin
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { CustomersPage, HomePage, OrdersPage, ProductsPage, SettingsPage } from './pages.tsx';
import { AdminShell } from './shell.tsx';

/** The shell as root, and one route per section. */
const rootRoute = createRootRoute({ component: AdminShell });

/**
 * Creates a section route under the shell.
 *
 * @param path - The URL path (kept literal for typed links).
 * @param component - The page.
 * @returns The route.
 */
const createPageRoute = <P extends string>(path: P, component: () => React.JSX.Element) =>
  createRoute({ getParentRoute: () => rootRoute, path, component });

/** Every route of the admin. */
const routeTree = rootRoute.addChildren([
  createPageRoute('/', HomePage),
  createPageRoute('/orders', OrdersPage),
  createPageRoute('/products', ProductsPage),
  createPageRoute('/customers', CustomersPage),
  createPageRoute('/settings', SettingsPage),
]);

/**
 * Builds the router over the route tree.
 *
 * @param history - Browser history when omitted; memory history in tests.
 * @returns The router.
 */
const buildRouter = (history?: RouterHistory) =>
  createRouter({ routeTree, ...(history ? { history } : {}) });

/** The admin router type, for typed links. */
export type AdminRouter = ReturnType<typeof buildRouter>;

/**
 * Creates the admin router: the shell as root and one route per section.
 *
 * @param history - Browser history by default; memory history in tests.
 * @returns The router.
 * @see AdminShell - the root layout.
 */
export function createAdminRouter(history?: RouterHistory): AdminRouter {
  return buildRouter(history);
}

declare module '@tanstack/react-router' {
  interface Register {
    router: AdminRouter;
  }
}
