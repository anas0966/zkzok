/**
 * The admin shell (Figma: sidebar 240px, header, content): navigation, language and theme
 * switches, and the live API status.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import {
  applyColorTheme,
  Avatar,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
  readPreferredColorTheme,
  SidebarItem,
  Switch,
  type IconName,
  readInitials,
} from '@zkzok/ui';
import { useLayoutEffect, useState } from 'react';
import { fetchApiHealth } from './api.ts';
import { fetchSession, signOut } from './auth.ts';
import {
  chooseCurrentAccount,
  chooseCurrentStore,
  useCurrentAccount,
  useCurrentStoreId,
} from './current-account.ts';
import { useAccountStores } from './hub-parts.tsx';
import type { AdminCatalog } from './messages.ts';
import { AccountNotices } from './pages.tsx';
import { SESSION_QUERY_KEY, SESSION_STALE_MS } from './session.ts';

/** The current store's sections: path under `/s/$storeId`, icon and label key. */
const STORE_NAVIGATION = [
  { section: '', icon: 'home', label: 'admin.nav.home' },
  { section: 'orders', icon: 'cart', label: 'admin.nav.orders' },
  { section: 'products', icon: 'tag', label: 'admin.nav.products' },
  { section: 'customers', icon: 'users', label: 'admin.nav.customers' },
  { section: 'settings', icon: 'settings', label: 'admin.nav.settings' },
] as const satisfies readonly { section: string; icon: IconName; label: keyof AdminCatalog }[];

/**
 * The account switcher (top of the sidebar): the current account and its store count; with
 * several accounts, a menu to change it.
 *
 * @returns The switcher.
 * @see chooseCurrentAccount - saves the choice.
 */
function AccountSwitcher(): React.JSX.Element | null {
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
 * @see signOut - ends the session on the server.
 */
function AccountMenu(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  // Already loaded by the `_app` route guard.
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    staleTime: SESSION_STALE_MS,
  });
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const logOut = useMutation({
    mutationFn: signOut,
    onSettled: async () => {
      queryClient.setQueryData(SESSION_QUERY_KEY, null);
      await navigate({ to: '/sign-in' });
    },
  });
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
 * The page frame: sidebar with the current page marked, a header with the API status and
 * the language and theme switches, and the routed page.
 *
 * @returns The shell around the current route.
 * @see ApiStatusBadge - the header status.
 */
export function AdminShell(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n<AdminCatalog>();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [theme, setTheme] = useState(() => readPreferredColorTheme());
  useLayoutEffect(() => {
    applyColorTheme(theme);
  }, [theme]);
  const otherLocale = locale === 'ar' ? 'en' : 'ar';
  const { account, stores } = useAccountStores();
  const openStoreCount = stores.filter((store) => store.status !== 'archived').length;
  const canSeeBilling = hasAccess(
    account?.permissions.find((row) => row.area === 'payouts'),
    'view',
  );
  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col gap-4 border-e border-border bg-sidebar p-3">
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
          <StoreSwitcher />
          <StoreSections pathname={pathname} />
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-end gap-4 border-b border-border px-6">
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
        <main className="flex flex-1 flex-col gap-6 p-6">
          <AccountNotices />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
