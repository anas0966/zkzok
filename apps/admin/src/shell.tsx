/**
 * The admin shell (Figma: sidebar 240px, header, content): navigation, language and theme
 * switches, and the live API status.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import {
  applyColorTheme,
  Badge,
  Button,
  readPreferredColorTheme,
  SidebarItem,
  Switch,
  type IconName,
} from '@zkzok/ui';
import { useLayoutEffect, useState } from 'react';
import { fetchApiHealth } from './api.ts';
import type { AdminCatalog } from './messages.ts';

/** Sidebar entries: path, icon and label key. */
const NAVIGATION = [
  { to: '/', icon: 'home', label: 'admin.nav.home' },
  { to: '/orders', icon: 'cart', label: 'admin.nav.orders' },
  { to: '/products', icon: 'tag', label: 'admin.nav.products' },
  { to: '/customers', icon: 'users', label: 'admin.nav.customers' },
  { to: '/settings', icon: 'settings', label: 'admin.nav.settings' },
] as const satisfies readonly { to: string; icon: IconName; label: keyof AdminCatalog }[];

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
  return (
    <div className="flex min-h-svh bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col gap-4 border-e border-border bg-sidebar p-3">
        <span className="px-2 pt-1 text-heading-h5">{t('admin.appName')}</span>
        <nav aria-label={t('admin.navigation')} className="flex flex-col gap-0.5">
          {NAVIGATION.map((item) => (
            <SidebarItem key={item.to} icon={item.icon} active={pathname === item.to} asChild>
              <Link to={item.to}>{t(item.label)}</Link>
            </SidebarItem>
          ))}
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
        </header>
        <main className="flex flex-1 flex-col gap-6 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
