/**
 * Routes of the admin (TanStack Router, routes in code): guest screens under `_guest`
 * (signed-in users are sent home), everything else under `_app` (guests are sent to sign in).
 * @module admin
 */
import type { QueryClient } from '@tanstack/react-query';
import { isSupportedLocale, type SupportedLocale } from '@zkzok/i18n/locales';
import { loadScopeCatalog } from '@zkzok/i18n/react';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  notFound,
  Outlet,
  redirect,
  type RouteComponent,
  type RouterHistory,
} from '@tanstack/react-router';
import { chooseCurrentStore, readCurrentStoreChoice } from './current-account.ts';
import { startProductsPageReads } from './catalog-reads.ts';
import {
  loadActivityCatalog,
  loadAppsCatalog,
  loadInventoryCatalog,
  loadOnlineStoreCatalog,
  loadBillingCatalog,
  loadDomainsCatalog,
  loadNotificationsCatalog,
  loadCustomersCatalog,
  loadOrdersCatalog,
  loadSalesCatalog,
  loadVerificationCatalog,
  loadProductCatalog,
} from './messages.ts';
import {
  readOrderListSearch,
  startOrdersPageReads,
  type OrderListSearch,
} from './orders-list-api.ts';
import { HomePage, NotFoundPage, RouteErrorPage } from './pages.tsx';

import {
  readAbandonedSearch,
  readCustomerListSearch,
  readImportSearch,
  readReturnListSearch,
  readProductListSearch,
  type ProductListSearch,
  readResetPasswordSearch,
  readSignInSearch,
  readVerifyEmailSearch,
} from './search.ts';
import {
  MY_ACCOUNTS_QUERY,
  readCachedSession,
  readCachedStores,
  startSignedInReads,
} from './session.ts';
import type { SetupStore } from './setup-api.ts';
import { AdminShell } from './shell.tsx';

// Screens load on demand, so the first page carries only the shell and the sign-in screens.
// Guest screens load on their own: a signed-in person never downloads them (P1-11 budget).
/**
 * Starts fetching a section's messages, in the language the page shows, alongside the code
 * of the route that needs them (P2-13): they then arrive together, and the screen's data
 * requests are not held back waiting for them.
 *
 * @param loadCatalog - The section's loader (`loadProductCatalog`…).
 * @param page - The route's code being fetched.
 * @returns The route's code, unchanged.
 * @see loadScopeCatalog - the shared fetch the section's `I18nScope` then reads.
 */
function loadSectionMessagesEarly<T>(
  loadCatalog: (locale: SupportedLocale) => Promise<Record<string, string>>,
  page: Promise<T>,
): Promise<T> {
  const locale = document.documentElement.lang;
  if (isSupportedLocale(locale)) {
    // A failure is left to the section's scope, which fetches again and reports it.
    loadScopeCatalog(loadCatalog, locale).catch(() => undefined);
  }
  return page;
}

const AuthLayout = lazyRouteComponent(() => import('./auth-pages.tsx'), 'AuthLayout');
const SignInPage = lazyRouteComponent(() => import('./auth-pages.tsx'), 'SignInPage');
const SignUpPage = lazyRouteComponent(() => import('./auth-pages.tsx'), 'SignUpPage');
const VerifyEmailPage = lazyRouteComponent(() => import('./auth-pages.tsx'), 'VerifyEmailPage');
const ForgotPasswordPage = lazyRouteComponent(
  () => import('./auth-pages.tsx'),
  'ForgotPasswordPage',
);
const ResetPasswordPage = lazyRouteComponent(() => import('./auth-pages.tsx'), 'ResetPasswordPage');
const ActivityPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadActivityCatalog, import('./activity-page.tsx')),
  'ActivityPage',
);
const AcceptInvitePage = lazyRouteComponent(() => import('./invite-page.tsx'), 'AcceptInvitePage');
const ProductsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadProductCatalog, import('./products-page.tsx')),
  'ProductsPage',
);
// The editor carries the rich-text editor (TipTap), so it loads only when opened (ADR-0018).
const ProductEditorPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadProductCatalog, import('./product-editor/page.tsx')),
  'ProductEditorPage',
);
const CollectionsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadProductCatalog, import('./collections-page.tsx')),
  'CollectionsPage',
);
// The collection editor reuses the product editor's rich text and cards (P2-06).
const CollectionEditorPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadProductCatalog, import('./collection-editor/page.tsx')),
  'CollectionEditorPage',
);
const ProductImportPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadProductCatalog, import('./import-page.tsx')),
  'ProductImportPage',
);
const WarehousesPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./warehouses-page.tsx')),
  'WarehousesPage',
);
const WarehousePage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./warehouse-page.tsx')),
  'WarehousePage',
);
const TransfersPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./transfers-page.tsx')),
  'TransfersPage',
);
const NewTransferPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./transfers-page.tsx')),
  'NewTransferPage',
);
const InventoryPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./inventory-page.tsx')),
  'InventoryPage',
);
const StoreLocationsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadInventoryCatalog, import('./store-locations-page.tsx')),
  'StoreLocationsPage',
);
const ThemesPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./online-store-pages.tsx')),
  'ThemesPage',
);
const ThemeEditorPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./theme-editor-page.tsx')),
  'ThemeEditorPage',
);
const ContentPagesPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./content-pages-page.tsx')),
  'ContentPagesPage',
);
const ContentPageEditorPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./content-page-editor.tsx')),
  'ContentPageEditorPage',
);
const MenusPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./menus-page.tsx')),
  'MenusPage',
);
const PaymentsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadSalesCatalog, import('./payments-page.tsx')),
  'PaymentsPage',
);
const PayoutsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadSalesCatalog, import('./payouts-page.tsx')),
  'PayoutsPage',
);
const VerificationPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadVerificationCatalog, import('./verification-page.tsx')),
  'VerificationPage',
);
const VerificationWizardPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadVerificationCatalog, import('./verification-wizard.tsx')),
  'VerificationWizardPage',
);
const CheckoutSettingsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadSalesCatalog, import('./checkout-settings-page.tsx')),
  'CheckoutSettingsPage',
);
const ShippingPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadSalesCatalog, import('./shipping-page.tsx')),
  'ShippingPage',
);
// The orders (P4-06b), with their messages.
const OrdersPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./orders-page.tsx')),
  'OrdersPage',
);
const OrderPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./order-page.tsx')),
  'OrderPage',
);
// The customers (P4-08b), with their messages.
const CustomersPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadCustomersCatalog, import('./customers-page.tsx')),
  'CustomersPage',
);
const CustomerPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadCustomersCatalog, import('./customer-page.tsx')),
  'CustomerPage',
);
// Fulfilment and returns (P4-07c), with the orders' messages.
const FulfillPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./fulfill-page.tsx')),
  'FulfillPage',
);
const PackingSlipPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./packing-slip-page.tsx')),
  'PackingSlipPage',
);
// The abandoned checkouts (P4-10b), with the orders' messages.
const AbandonedCheckoutsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./abandoned-page.tsx')),
  'AbandonedCheckoutsPage',
);
const ReturnsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./returns-page.tsx')),
  'ReturnsPage',
);
const ReturnPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOrdersCatalog, import('./return-page.tsx')),
  'ReturnPage',
);
const TaxesPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadSalesCatalog, import('./taxes-page.tsx')),
  'TaxesPage',
);
// Plan & billing (39) and changing the plan (92), P5-12: one chunk.
const BillingPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadBillingCatalog, import('./billing-page.tsx')),
  'BillingPage',
);
const PlanChangePage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadBillingCatalog, import('./plan-change-page.tsx')),
  'PlanChangePage',
);
const DomainsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadDomainsCatalog, import('./domains-page.tsx')),
  'DomainsPage',
);
// The apps screens (P5-02): one chunk for the App Store, an app's page and the installed apps.
const AppsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadAppsCatalog, import('./apps-page.tsx')),
  'AppsPage',
);
const AppPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadAppsCatalog, import('./apps-page.tsx')),
  'AppPage',
);
const InstalledAppsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadAppsCatalog, import('./apps-page.tsx')),
  'InstalledAppsPage',
);
const NotificationsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadNotificationsCatalog, import('./notifications-page.tsx')),
  'NotificationsPage',
);
const RedirectsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./redirects-page.tsx')),
  'RedirectsPage',
);
const SearchSynonymsPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./search-synonyms-page.tsx')),
  'SearchSynonymsPage',
);
const PreferencesPage = lazyRouteComponent(
  () => loadSectionMessagesEarly(loadOnlineStoreCatalog, import('./preferences-page.tsx')),
  'PreferencesPage',
);
const ProfilePage = lazyRouteComponent(() => import('./profile-page.tsx'), 'ProfilePage');
const MorePage = lazyRouteComponent(() => import('./more-page.tsx'), 'MorePage');
const RolesPage = lazyRouteComponent(() => import('./roles-page.tsx'), 'RolesPage');
const StoresPage = lazyRouteComponent(() => import('./stores-page.tsx'), 'StoresPage');
const SubscriptionsPage = lazyRouteComponent(
  () => import('./subscriptions-page.tsx'),
  'SubscriptionsPage',
);
const TeamPage = lazyRouteComponent(() => import('./team-page.tsx'), 'TeamPage');
const TwoFactorChallengePage = lazyRouteComponent(
  () => import('./two-factor-pages.tsx'),
  'TwoFactorChallengePage',
);
const TwoFactorSetupPage = lazyRouteComponent(
  () => import('./two-factor-pages.tsx'),
  'TwoFactorSetupPage',
);
const NewStoreDetailsPage = lazyRouteComponent(
  () => import('./setup-pages.tsx'),
  'NewStoreDetailsPage',
);
const SetupLayout = lazyRouteComponent(() => import('./setup-pages.tsx'), 'SetupLayout');
const StoreDetailsPage = lazyRouteComponent(() => import('./setup-pages.tsx'), 'StoreDetailsPage');
const StoreMarketsPage = lazyRouteComponent(() => import('./setup-pages.tsx'), 'StoreMarketsPage');
const StorePlanPage = lazyRouteComponent(() => import('./setup-pages.tsx'), 'StorePlanPage');
const StoreReadyPage = lazyRouteComponent(() => import('./setup-pages.tsx'), 'StoreReadyPage');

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
    // The session, the stores and the accounts are asked for together: every screen needs
    // them, and asking one after another cost the first screen a round trip each (P1-11).
    // The entry already started them before the first render (P2-13); these calls share
    // the same requests. Without a session the other two simply fail and are asked again
    // after sign-in.
    startSignedInReads(context.queryClient, location.pathname);
    const [user, stores] = await Promise.all([
      readCachedSession(context.queryClient),
      readCachedStores(context.queryClient),
    ]);
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    if (!user) throw redirect({ to: '/sign-in', search: { redirect: location.href } });
    // A person without any store or account starts with the setup wizard (screen 03); a
    // member without a store yet (or waiting on two-factor) stays in the admin.
    if (stores?.length === 0) {
      const accounts = await context.queryClient.query(MY_ACCOUNTS_QUERY).catch(() => null);
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
      if (accounts?.length === 0) throw redirect({ to: '/setup' });
    }
    return { user };
  },
});

/** An invitation link (screen 55): open to everyone, signed in or not, in the guest layout. */
const inviteRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_invite',
  component: AuthLayout,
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
const createSetupStepRoute = <P extends string>(path: P, component: RouteComponent) =>
  createRoute({ getParentRoute: () => setupRoute, path, component });

/**
 * Creates a section route inside the signed-in admin.
 *
 * @param path - The URL path (kept literal for typed links).
 * @param component - The page.
 * @returns The route.
 */
const createPageRoute = <P extends string>(path: P, component: RouteComponent) =>
  createRoute({ getParentRoute: () => appRoute, path, component });

/**
 * Picks the store `/` opens: the saved current store while it is open (not archived), else
 * the first open store.
 *
 * @param stores - The person's stores.
 * @param savedId - The saved current store, if any.
 * @returns The store's id, or `null` when no store is open (the hub, `/stores`, then).
 */
export function chooseStoreHomeId(
  stores: readonly Pick<SetupStore, 'id' | 'status'>[],
  savedId: string | null,
): string | null {
  const open = stores.filter((store) => store.status !== 'archived');
  return (open.find((store) => store.id === savedId) ?? open[0])?.id ?? null;
}

/** The store sections, by path under `/s/$storeId`. */
const STORE_SECTIONS = {
  orders: OrdersPage,
  products: ProductsPage,
  customers: CustomersPage,
  settings: StoreLocationsPage,
} as const;

/**
 * Finds where `/` and the old section links (`/orders`…) go: that section of the current
 * store, or the hub when no store is open.
 *
 * @param context - The router context (cached stores).
 * @param section - The section, or `undefined` for the store's home.
 * @returns Never; always redirects.
 * @throws A redirect, which TanStack Router follows.
 */
async function navigateToCurrentStore(
  context: AdminRouterContext,
  section?: keyof typeof STORE_SECTIONS,
): Promise<never> {
  const storeId = chooseStoreHomeId(
    (await readCachedStores(context.queryClient)) ?? [],
    readCurrentStoreChoice(),
  );
  if (!storeId) {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
    throw redirect({ to: '/stores' });
  }
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
  throw section
    ? redirect({ to: `/s/$storeId/${section}`, params: { storeId } })
    : redirect({ to: '/s/$storeId', params: { storeId } });
}

/**
 * A store's routes: shown only for a store the person sees and that is not archived (any
 * other reads as "not found"); opening one makes it the current store.
 */
const storeRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/s/$storeId',
  component: Outlet,
  beforeLoad: async ({ context, params }) => {
    const store = (await readCachedStores(context.queryClient))?.find(
      (candidate) => candidate.id === params.storeId,
    );
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router signals "not found" by throwing.
    if (!store || store.status === 'archived') throw notFound();
    chooseCurrentStore(store.id);
  },
});

/**
 * Creates a section of the current store.
 *
 * @param path - The path under `/s/$storeId` (kept literal for typed links).
 * @param component - The page.
 * @returns The route.
 */
const createStoreSectionRoute = <P extends string>(path: P, component: RouteComponent) =>
  createRoute({ getParentRoute: () => storeRoute, path, component });

/**
 * Creates an old section link (`/orders`…) that now opens that section of the current store.
 *
 * @param section - The section.
 * @returns The route.
 */
const createLegacySectionRoute = (section: keyof typeof STORE_SECTIONS) =>
  createRoute({
    getParentRoute: () => appRoute,
    path: `/${section}`,
    beforeLoad: ({ context }: { context: AdminRouterContext }) =>
      navigateToCurrentStore(context, section),
  });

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
  inviteRoute.addChildren([
    createRoute({
      getParentRoute: () => inviteRoute,
      path: '/invite/$token',
      component: AcceptInvitePage,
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
    createRoute({
      getParentRoute: () => appRoute,
      path: '/',
      beforeLoad: ({ context }: { context: AdminRouterContext }) => navigateToCurrentStore(context),
    }),
    createLegacySectionRoute('orders'),
    createLegacySectionRoute('products'),
    createLegacySectionRoute('customers'),
    createLegacySectionRoute('settings'),
    storeRoute.addChildren([
      createStoreSectionRoute('/', HomePage),
      // The orders (P4-06b): the list keeps its tab, search, filter and page in the address.
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'orders',
        component: OrdersPage,
        validateSearch: readOrderListSearch,
        // The list leaves with the page's code, not after it renders (P5-01).
        staticData: {
          startEarlyReads: (queryClient, params, search) => {
            const storeId = params['storeId'];
            if (storeId) startOrdersPageReads(queryClient, storeId, readOrderListSearch(search));
          },
        },
        loaderDeps: ({ search }) => search,
        loader: ({
          context,
          params,
          deps,
        }: {
          context: AdminRouterContext;
          params: { storeId: string };
          deps: OrderListSearch;
        }) => {
          startOrdersPageReads(context.queryClient, params.storeId, deps);
        },
      }),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'orders/returns',
        component: ReturnsPage,
        validateSearch: readReturnListSearch,
      }),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'orders/abandoned',
        component: AbandonedCheckoutsPage,
        validateSearch: readAbandonedSearch,
      }),
      createStoreSectionRoute('orders/returns/$returnId', ReturnPage),
      createStoreSectionRoute('orders/$orderId', OrderPage),
      createStoreSectionRoute('orders/$orderId/fulfill', FulfillPage),
      // The packing slip to print (P5-08), full screen without prices.
      createStoreSectionRoute('orders/$orderId/packing-slip', PackingSlipPage),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'products',
        component: ProductsPage,
        validateSearch: readProductListSearch,
        // The store and the list leave with the page's code, not after it renders (P2-13).
        staticData: {
          startEarlyReads: (queryClient, params, search) => {
            const storeId = params['storeId'];
            if (storeId)
              startProductsPageReads(queryClient, storeId, readProductListSearch(search));
          },
        },
        loaderDeps: ({ search }) => search,
        loader: ({
          context,
          params,
          deps,
        }: {
          context: AdminRouterContext;
          params: { storeId: string };
          deps: ProductListSearch;
        }) => {
          startProductsPageReads(context.queryClient, params.storeId, deps);
        },
      }),
      createStoreSectionRoute('products/new', ProductEditorPage),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'products/import',
        component: ProductImportPage,
        validateSearch: readImportSearch,
      }),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'products/collections',
        component: CollectionsPage,
        staticData: {
          startEarlyReads: (queryClient, params) => {
            const storeId = params['storeId'];
            // Imported here: the list's query stays out of the first load (`pnpm budget`).
            if (storeId) {
              import('./collections-api.ts').then(
                ({ startCollectionsPageReads }) => {
                  startCollectionsPageReads(queryClient, storeId);
                },
                () => undefined,
              );
            }
          },
        },
      }),
      createStoreSectionRoute('products/collections/new', CollectionEditorPage),
      createStoreSectionRoute('products/collections/$collectionId', CollectionEditorPage),
      createStoreSectionRoute('products/$productId', ProductEditorPage),
      createStoreSectionRoute('inventory', InventoryPage),
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'customers',
        component: STORE_SECTIONS.customers,
        validateSearch: readCustomerListSearch,
      }),
      createStoreSectionRoute('customers/$customerId', CustomerPage),
      // The online store (P3-06a): its themes (93), and the theme editor (19), full screen.
      createStoreSectionRoute('online-store', ThemesPage),
      createStoreSectionRoute('online-store/themes/editor', ThemeEditorPage),
      // Its content pages (P3-06b): the list (94) and the editor.
      createStoreSectionRoute('online-store/pages', ContentPagesPage),
      createStoreSectionRoute('online-store/pages/new', ContentPageEditorPage),
      createStoreSectionRoute('online-store/pages/$pageId', ContentPageEditorPage),
      // Its navigation menus (P3-06c, 96).
      createStoreSectionRoute('online-store/navigation', MenusPage),
      // Its redirects (97) and preferences (98), P3-06d.
      createStoreSectionRoute('online-store/redirects', RedirectsPage),
      createStoreSectionRoute('online-store/preferences', PreferencesPage),
      // Its search synonyms (97b), P5-11.
      createStoreSectionRoute('online-store/search', SearchSynonymsPage),
      // Locations are the store's only settings page so far (P2-07); Settings opens them.
      createRoute({
        getParentRoute: () => storeRoute,
        path: 'settings',
        beforeLoad: ({ params }: { params: { storeId: string } }) => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects by throwing.
          throw redirect({ to: '/s/$storeId/settings/locations', params });
        },
      }),
      createStoreSectionRoute('settings/locations', StoreLocationsPage),
      // Its domains (P3-08b, screen 46).
      createStoreSectionRoute('settings/payments', PaymentsPage),
      // Payments & payouts (70, P5-07): from the payouts card on 40 and the dispute alert.
      createStoreSectionRoute('payouts', PayoutsPage),
      createStoreSectionRoute('settings/verification', VerificationPage),
      // The verification wizard (151–155, P5-03b), full screen.
      createStoreSectionRoute('verification/$step', VerificationWizardPage),
      createStoreSectionRoute('settings/checkout', CheckoutSettingsPage),
      createStoreSectionRoute('settings/shipping', ShippingPage),
      createStoreSectionRoute('settings/taxes', TaxesPage),
      createStoreSectionRoute('settings/domains', DomainsPage),
      createStoreSectionRoute('settings/billing', BillingPage),
      createStoreSectionRoute('settings/billing/change', PlanChangePage),
      // Its notifications (P4-09b, screen 47).
      createStoreSectionRoute('settings/notifications', NotificationsPage),
      createStoreSectionRoute('apps', AppsPage),
      createStoreSectionRoute('apps/installed', InstalledAppsPage),
      createStoreSectionRoute('apps/$appId', AppPage),
    ]),
    createPageRoute('/profile', ProfilePage),
    createPageRoute('/more', MorePage),
    createPageRoute('/stores', StoresPage),
    createPageRoute('/subscriptions', SubscriptionsPage),
    createPageRoute('/team', TeamPage),
    createPageRoute('/warehouses', WarehousesPage),
    createPageRoute('/warehouses/transfers', TransfersPage),
    createPageRoute('/warehouses/transfers/new', NewTransferPage),
    createPageRoute('/warehouses/$locationId', WarehousePage),
    createPageRoute('/activity', ActivityPage),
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
  createRouter({
    routeTree,
    context: { queryClient },
    defaultNotFoundComponent: NotFoundPage,
    defaultErrorComponent: RouteErrorPage,
    ...(history ? { history } : {}),
  });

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
  const router = buildRouter(queryClient, history);
  loadInitialScreens(router);
  return router;
}

/**
 * Starts downloading the screens of the first URL right away, alongside the session check,
 * instead of after it (P1-11: first-screen time), and the reads its routes declare in
 * `staticData.startEarlyReads` (P3-01). A failure is left to the normal load.
 *
 * @param router - The new router, before its first load.
 * @returns Nothing; the downloads run in the background.
 * @see createAdminRouter - the caller.
 */
function loadInitialScreens(router: AdminRouter): void {
  const { pathname } = router.state.location;
  // The router types the parsed search loosely; the routes' own readers check it.
  const search = router.state.location.search as Record<string, unknown>;
  const [routes, params] = router.getMatchedRoutes(pathname);
  for (const route of routes) {
    void Promise.resolve(router.loadRouteChunk(route)).catch(() => undefined);
    route.options.staticData?.startEarlyReads?.(router.options.context.queryClient, params, search);
  }
}

declare module '@tanstack/react-router' {
  interface Register {
    router: AdminRouter;
  }
  interface StaticDataRouteOption {
    /**
     * Starts a route's reads when it is the first screen, alongside the session check rather
     * than after the guards (`loadInitialScreens`). Its loader still covers later visits.
     */
    startEarlyReads?: (
      queryClient: QueryClient,
      params: Readonly<Record<string, string>>,
      search: Record<string, unknown>,
    ) => void;
  }
}
