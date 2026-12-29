/**
 * The admin shell (Figma: sidebar 240px, header, content): navigation, language and theme
 * switches, and the live API status.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import {
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
  IconButton,
  SidebarItem,
  Switch,
  type IconName,
  readInitials,
} from '@zkzok/ui';
import { fetchApiHealth } from './api.ts';
import { useCommandShortcut } from './command-shortcut.ts';
import { fetchSession } from './auth.ts';
import {
  chooseCurrentAccount,
  chooseCurrentStore,
  useCurrentAccount,
  useCurrentStoreId,
} from './current-account.ts';
import { useAccountStores } from './hub-parts.tsx';
import type { AdminCatalog } from './messages.ts';
import { AccountNotices, StoreClosedNotice } from './pages.tsx';
import { lazy, Suspense, useCallback, useState } from 'react';
import { useColorThemeChoice } from './preferences.ts';
import { SESSION_QUERY_KEY, SESSION_STALE_MS, useSignOut } from './session.ts';

/**
 * Screens without the sidebar and top bar: the theme editor (19, P3-06a) and the business
 * verification wizard (151–155, P5-03b), and the packing slip to print (P5-08).
 */
/** The palette (82), loaded the first time it opens: it stays out of the first load. */
const CommandPalette = lazy(async () => ({
  default: (await import('./command-palette.tsx')).CommandPalette,
}));

/** A store's own pages, `/s/<store>/…`: the palette (82) searches that store. */
const STORE_PATH = /^\/s\/([^/]+)/u;

const FULL_SCREEN_PATH =
  /^\/s\/[^/]+\/(?:online-store\/themes\/editor|verification\/[\w-]+|orders\/[\w-]+\/packing-slip)\/?$/u;

/** The current store's sections: path under `/s/$storeId`, icon and label key. */
const STORE_NAVIGATION = [
  { section: '', icon: 'home', label: 'admin.nav.home' },
  { section: 'orders', icon: 'cart', label: 'admin.nav.orders' },
  { section: 'products', icon: 'tag', label: 'admin.nav.products' },
  { section: 'inventory', icon: 'box', label: 'admin.nav.inventory' },
  { section: 'customers', icon: 'users', label: 'admin.nav.customers' },
  { section: 'online-store', icon: 'globe', label: 'admin.nav.onlineStore' },
  { section: 'apps', icon: 'blocks', label: 'admin.nav.apps' },
  { section: 'settings', icon: 'settings', label: 'admin.nav.settings' },
] as const satisfies readonly { section: string; icon: IconName; label: keyof AdminCatalog }[];

/**
 * The account switcher (top of the sidebar): the current account and its store count; with
 * several accounts, a menu to change it.
 *
 * @returns The switcher.
 * @see chooseCurrentAccount - saves the choice.
 */
export function AccountSwitcher(): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const { account, accounts } = useCurrentAccount();
  const { stores } = useAccountStores();
  if (!account) return null;
  const summary = (
    <span className="flex min-w-0 flex-1 items-center gap-2 text-start">
      <Avatar initials={readInitials(account.name)} />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-label-default">{account.name}</span>
        <span className="text-body-small text-muted-foreground">
          {t('admin.accountSwitcher.summary', {
            count: stores.filter((store) => store.status !== 'archived').length,
          })}
        </span>
      </span>
    </span>
  );
  if (accounts.length < 2) {
    return <div className="flex rounded-lg border border-border p-2">{summary}</div>;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('admin.accountSwitcher.label')}
          className="flex items-center gap-2 rounded-lg border border-border p-2 hover:bg-accent"
        >
          {summary}
          <Icon name="updown" size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {accounts.map((option) => (
          <DropdownMenuItem
            key={option.id}
            icon={option.id === account.id ? 'check' : 'building'}
            onSelect={() => {
              chooseCurrentAccount(option.id);
              void navigate({ to: '/stores' });
            }}
          >
            {option.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The store switcher: the current account's stores (archived ones left out); choosing one
 * makes it the current store and opens its home.
 *
 * @returns The list.
 * @see chooseCurrentStore - saves the choice.
 */
function StoreSwitcher(): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const { stores } = useAccountStores();
  const open = stores.filter((store) => store.status !== 'archived');
  const currentId = useCurrentStoreId(open.map((store) => store.id));
  if (open.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2 pt-2 text-label-small text-muted-foreground">
        {t('admin.nav.storesGroup')}
      </span>
      {open.map((store) => (
        <SidebarItem key={store.id} icon="circle" active={store.id === currentId} asChild>
          <button
            type="button"
            className="w-full text-start"
            onClick={() => {
              chooseCurrentStore(store.id);
              void navigate({ to: '/s/$storeId', params: { storeId: store.id } });
            }}
          >
            {store.name}
          </button>
        </SidebarItem>
      ))}
    </div>
  );
}

/**
 * The current store's sections (home, orders, products…), linked under `/s/$storeId`;
 * hidden while no store is open.
 *
 * @param props - The current path, to mark the open section.
 * @returns The links, or nothing.
 */
function StoreSections({ pathname }: { readonly pathname: string }): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const { stores } = useAccountStores();
  const open = stores.filter((store) => store.status !== 'archived');
  const storeId = useCurrentStoreId(open.map((store) => store.id));
  if (!storeId) return null;
  const base = `/s/${storeId}`;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2 pt-2 text-label-small text-muted-foreground">
        {t('admin.nav.storeGroup')}
      </span>
      {STORE_NAVIGATION.map((item) => {
        const path = item.section ? `${base}/${item.section}` : base;
        return (
          <SidebarItem
            key={item.section}
            icon={item.icon}
            active={item.section ? pathname.startsWith(path) : pathname === base}
            asChild
          >
            <Link to={path}>{t(item.label)}</Link>
          </SidebarItem>
        );
      })}
    </div>
  );
}

/** How often the API status is refreshed while connected, and while not, in milliseconds. */
const HEALTH_REFRESH_MS = { ready: 15_000, down: 5_000 } as const;

/**
 * Shows whether the API answers: checking, connected or unavailable.
 *
 * @returns The status badge.
 * @see fetchApiHealth - the check.
 */
export function ApiStatusBadge(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const health = useQuery({
    queryKey: ['api-health'],
    queryFn: () => fetchApiHealth(),
    // Retry sooner while the server is down, so recovery shows quickly.
    refetchInterval: (query) =>
      query.state.data?.status === 'ready' ? HEALTH_REFRESH_MS.ready : HEALTH_REFRESH_MS.down,
    retry: false,
  });
  if (health.isPending) return <Badge variant="secondary">{t('admin.api.checking')}</Badge>;
  const ready = health.data?.status === 'ready';
  return (
    <Badge
      variant={ready ? 'success' : 'destructive'}
      icon={ready ? 'check' : 'alert'}
      role="status"
    >
      {t(ready ? 'admin.api.ready' : 'admin.api.down')}
    </Badge>
  );
}

/**
 * Who is signed in, and the log-out button. Logging out clears the cached session and
 * returns to the sign-in screen.
 *
 * @returns The account controls of the header.
 * @see useSignOut - logs out.
 */
function AccountMenu(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  // Already loaded by the `_app` route guard.
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    staleTime: SESSION_STALE_MS,
  });
  const logOut = useSignOut();
  return (
    <div className="flex items-center gap-2">
      <Link
        to="/profile"
        className="text-body-small text-muted-foreground underline-offset-4 hover:underline"
      >
        {t('admin.account.signedInAs', { name: session.data?.name ?? '' })}
      </Link>
      <Button
        variant="ghost"
        icon="logout"
        disabled={logOut.isPending}
        onClick={() => {
          logOut.mutate();
        }}
      >
        {t('admin.account.signOut')}
      </Button>
    </div>
  );
}

/**
 * The current store's tabs on a phone (Figma 213): its sections without "Settings",
 * inventory and the online store, which live on the "More" page.
 */
const PHONE_STORE_TABS = STORE_NAVIGATION.filter(
  (item) =>
    item.section !== 'settings' && item.section !== 'inventory' && item.section !== 'online-store',
);

/** One tab of the phone's tab bar. */
interface PhoneTab {
  readonly key: string;
  readonly path: string;
  readonly icon: IconName;
  readonly label: string;
  readonly active: boolean;
}

/** Tab look: icon over label; the open tab is in the foreground colour. */
const PHONE_TAB_CLASSES =
  'flex flex-1 flex-col items-center gap-1 py-2 text-label-small text-muted-foreground aria-[current=page]:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * The phone's tab bar (Figma 213, below 768px): the current store's sections and "More";
 * without an open store, "Stores" and "More".
 *
 * @param props - The current path, to mark the open tab.
 * @returns The bottom navigation.
 * @see MorePage - what "More" opens.
 */
function PhoneTabBar({ pathname }: { readonly pathname: string }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const { stores } = useAccountStores();
  const open = stores.filter((store) => store.status !== 'archived');
  const storeId = useCurrentStoreId(open.map((store) => store.id));
  const base = storeId ? `/s/${storeId}` : null;
  const tabs: PhoneTab[] = base
    ? PHONE_STORE_TABS.map((item) => {
        const path = item.section ? `${base}/${item.section}` : base;
        const active = item.section ? pathname.startsWith(path) : pathname === base;
        return { key: item.section || 'home', path, icon: item.icon, label: t(item.label), active };
      })
    : [
        {
          key: 'stores',
          path: '/stores',
          icon: 'store',
          label: t('admin.nav.stores'),
          active: pathname.startsWith('/stores'),
        },
      ];
  tabs.push({
    key: 'more',
    path: '/more',
    icon: 'more',
    label: t('admin.nav.more'),
    active: pathname === '/more',
  });
  return (
    <nav
      aria-label={t('admin.navigation')}
      className="fixed inset-x-0 bottom-0 z-10 flex border-t border-border bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          to={tab.path}
          className={PHONE_TAB_CLASSES}
          {...(tab.active ? { 'aria-current': 'page' as const } : {})}
        >
          <Icon name={tab.icon} size={22} />
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The phone's top bar (Figma 213): the open store (or the account) with a menu to switch
 * store or see them all, and the API status.
 *
 * @param props - What the bar's search opens.
 * @param props.onSearch - Opens the palette (82), or null outside a store.
 * @returns The bar, shown below 768px.
 * @see chooseCurrentStore - saves the choice.
 */
function PhoneTopBar({ onSearch }: { readonly onSearch: (() => void) | null }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const navigate = useNavigate();
  const { account, stores } = useAccountStores();
  const open = stores.filter((store) => store.status !== 'archived');
  const currentId = useCurrentStoreId(open.map((store) => store.id));
  const title = open.find((store) => store.id === currentId)?.name ?? account?.name ?? '';
  return (
    <header className="flex h-14 items-center justify-between gap-3 border-b border-border px-4 md:hidden">
      <DropdownMenu>
        <DropdownMenuTrigger className="flex min-w-0 items-center gap-2 rounded-lg p-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <Avatar initials={readInitials(title)} size="sm" />
          <span className="truncate text-label-default">{title}</span>
          <span className="sr-only">{t('admin.mobile.switchStore')}</span>
          <Icon name="updown" size={16} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {open.map((store) => (
            <DropdownMenuItem
              key={store.id}
              onSelect={() => {
                chooseCurrentStore(store.id);
                void navigate({ to: '/s/$storeId', params: { storeId: store.id } });
              }}
            >
              {store.name}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            icon="store"
            onSelect={() => {
              void navigate({ to: '/stores' });
            }}
          >
            {t('admin.nav.stores')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex items-center gap-2">
        {onSearch && (
          <IconButton
            icon="search"
            variant="ghost"
            label={t('admin.palette.title')}
            onClick={onSearch}
          />
        )}
        <ApiStatusBadge />
      </div>
    </header>
  );
}

/**
 * The page frame: sidebar with the current page marked, a header with the API status and
 * the language and theme switches, and the routed page. Below 768px the sidebar and header
 * give way to a top bar and a tab bar (Figma 213, 224b).
 *
 * @returns The shell around the current route.
 * @see ApiStatusBadge - the header status.
 * @see MorePage - what the phone's "More" tab opens.
 */
export function AdminShell(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n<AdminCatalog>();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [theme, setTheme] = useColorThemeChoice();
  const otherLocale = locale === 'ar' ? 'en' : 'ar';
  const { account, stores } = useAccountStores();
  const paletteStoreId = STORE_PATH.exec(pathname)?.[1] ?? null;
  const [searching, setSearching] = useState(false);
  // Once opened, the palette stays mounted so it closes with its animation and opens at once.
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  if (searching && !paletteLoaded) setPaletteLoaded(true);
  const togglePalette = useCallback(() => {
    if (paletteStoreId) setSearching((open) => !open);
  }, [paletteStoreId]);
  useCommandShortcut(togglePalette);
  const openStoreCount = stores.filter((store) => store.status !== 'archived').length;
  const canSeeBilling = hasAccess(
    account?.permissions.find((row) => row.area === 'payouts'),
    'view',
  );
  const canSeeWarehouses = hasAccess(
    account?.permissions.find((row) => row.area === 'warehouses'),
    'view',
  );
  // The theme editor (19) takes the whole window: its preview needs the width (P3-06a).
  if (FULL_SCREEN_PATH.test(pathname)) {
    return (
      <main className="min-h-svh bg-background text-foreground">
        <Outlet />
      </main>
    );
  }
  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className="hidden w-60 shrink-0 flex-col gap-4 border-e border-border bg-sidebar p-3 md:flex">
        <span className="px-2 pt-1 text-heading-h5">{t('admin.appName')}</span>
        <AccountSwitcher />
        <nav aria-label={t('admin.navigation')} className="flex flex-col gap-0.5">
          <span className="px-2 text-label-small text-muted-foreground">
            {t('admin.nav.account')}
          </span>
          <SidebarItem
            icon="store"
            active={pathname.startsWith('/stores')}
            {...(openStoreCount > 0 ? { count: openStoreCount } : {})}
            asChild
          >
            <Link to="/stores">{t('admin.nav.stores')}</Link>
          </SidebarItem>
          {canSeeBilling && (
            <SidebarItem icon="receipt" active={pathname.startsWith('/subscriptions')} asChild>
              <Link to="/subscriptions">{t('admin.nav.subscriptions')}</Link>
            </SidebarItem>
          )}
          <SidebarItem icon="users" active={pathname.startsWith('/team')} asChild>
            <Link to="/team">{t('admin.nav.team')}</Link>
          </SidebarItem>
          {canSeeWarehouses && (
            <SidebarItem icon="warehouse" active={pathname.startsWith('/warehouses')} asChild>
              <Link to="/warehouses">{t('admin.nav.warehouses')}</Link>
            </SidebarItem>
          )}
          <StoreSwitcher />
          <StoreSections pathname={pathname} />
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <PhoneTopBar
          onSearch={
            paletteStoreId
              ? () => {
                  setSearching(true);
                }
              : null
          }
        />
        <header className="hidden h-14 items-center justify-end gap-4 border-b border-border px-6 md:flex">
          {paletteStoreId && (
            <button
              type="button"
              aria-keyshortcuts="Meta+K Control+K"
              className="me-auto flex h-9 w-64 items-center gap-2 rounded-md border border-input bg-background px-3 text-body-default text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setSearching(true);
              }}
            >
              <Icon name="search" size={16} />
              <span className="flex-1 text-start">{t('admin.palette.trigger')}</span>
              <kbd className="rounded border border-border bg-muted px-1.5 font-sans text-label-small">
                {t('admin.palette.key.shortcut')}
              </kbd>
            </button>
          )}
          <ApiStatusBadge />
          <Switch
            label={t('admin.darkTheme')}
            checked={theme === 'dark'}
            onCheckedChange={(dark) => {
              setTheme(dark ? 'dark' : 'light');
            }}
          />
          <Button
            variant="outline"
            icon="languages"
            lang={otherLocale}
            onClick={() => {
              setLocale(otherLocale);
            }}
          >
            {t('admin.otherLanguage')}
          </Button>
          <AccountMenu />
        </header>
        {/* On a phone the tab bar covers the bottom, so the page leaves room for it. */}
        <main className="flex min-w-0 flex-1 flex-col gap-6 p-4 pb-24 md:p-6">
          <AccountNotices />
          {paletteStoreId && <StoreClosedNotice storeId={paletteStoreId} />}
          <Outlet />
        </main>
        <PhoneTabBar pathname={pathname} />
      </div>
      {paletteStoreId && paletteLoaded && (
        <Suspense fallback={null}>
          <CommandPalette storeId={paletteStoreId} open={searching} onOpenChange={setSearching} />
        </Suspense>
      )}
    </div>
  );
}
