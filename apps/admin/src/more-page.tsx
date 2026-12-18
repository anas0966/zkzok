/**
 * The phone's "More" page (Figma 224b, P1-11): the profile, the account's pages, then the
 * store settings, language, dark theme and log out, which the desktop shows in the sidebar
 * and header.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { useI18n } from '@zkzok/i18n/react';
import { Avatar, Icon, Switch, readInitials, type IconName } from '@zkzok/ui';
import { useId, type ReactNode } from 'react';
import { fetchSession } from './auth.ts';
import { useCurrentAccount, useCurrentStoreId } from './current-account.ts';
import { useAccountStores } from './hub-parts.tsx';
import type { AdminCatalog } from './messages.ts';
import { useColorThemeChoice } from './preferences.ts';
import { SESSION_QUERY_KEY, SESSION_STALE_MS, useSignOut } from './session.ts';
import { AccountSwitcher } from './shell.tsx';

/** Row look (Figma 224: 60px, icon tile, title, optional subtitle, chevron). */
const ROW_CLASSES =
  'flex w-full items-center gap-3 px-3 py-3 text-start hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';

/**
 * A rounded group of rows with separators between them.
 *
 * @param props - The rows.
 * @returns The group.
 */
function RowGroup({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return (
    <div className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {children}
    </div>
  );
}

/**
 * The icon tile and the texts of a row.
 *
 * @param props - Icon, title (optionally in another language) and subtitle.
 * @returns The row body.
 */
function RowContent({
  icon,
  title,
  subtitle,
  subtitleLang,
}: {
  readonly icon: IconName;
  readonly title: ReactNode;
  readonly subtitle?: string | undefined;
  readonly subtitleLang?: string | undefined;
}): React.JSX.Element {
  return (
    <>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon name={icon} size={18} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-label-default">{title}</span>
        {subtitle && (
          <span className="text-body-small text-muted-foreground" lang={subtitleLang}>
            {subtitle}
          </span>
        )}
      </span>
    </>
  );
}

/**
 * A row that opens a page.
 *
 * @param props - Destination, icon, title and subtitle.
 * @returns The link row with its chevron.
 */
function LinkRow({
  to,
  icon,
  title,
  subtitle,
}: {
  readonly to: string;
  readonly icon: IconName;
  readonly title: string;
  readonly subtitle?: string;
}): React.JSX.Element {
  return (
    <Link to={to} className={ROW_CLASSES}>
      <RowContent icon={icon} title={title} subtitle={subtitle} />
      <Icon name="right" size={16} className="text-muted-foreground" />
    </Link>
  );
}

/**
 * The dark-theme row: its title labels the switch.
 *
 * @returns The row.
 * @see useColorThemeChoice - the shared theme.
 */
function DarkThemeRow(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const [theme, setTheme] = useColorThemeChoice();
  const switchId = useId();
  return (
    <div className="flex items-center gap-3 px-3 py-3">
      <RowContent icon="palette" title={<label htmlFor={switchId}>{t('admin.darkTheme')}</label>} />
      <Switch
        id={switchId}
        checked={theme === 'dark'}
        onCheckedChange={(dark) => {
          setTheme(dark ? 'dark' : 'light');
        }}
      />
    </div>
  );
}

/**
 * Screen 224b: everything the phone's tab bar has no room for.
 *
 * @returns The page.
 * @see AdminShell - its phone tab bar opens this page.
 */
export function MorePage(): React.JSX.Element {
  const { t, locale, setLocale } = useI18n<AdminCatalog>();
  const session = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    staleTime: SESSION_STALE_MS,
  });
  const { accounts } = useCurrentAccount();
  const { account, stores } = useAccountStores();
  const open = stores.filter((store) => store.status !== 'archived');
  const storeId = useCurrentStoreId(open.map((store) => store.id));
  const logOut = useSignOut();
  const otherLocale = locale === 'ar' ? 'en' : 'ar';
  const name = session.data?.name ?? '';
  const canSeeBilling = hasAccess(
    account?.permissions.find((row) => row.area === 'payouts'),
    'view',
  );
  const canSeeWarehouses = hasAccess(
    account?.permissions.find((row) => row.area === 'warehouses'),
    'view',
  );
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-heading-h3">{t('admin.nav.more')}</h1>
      <RowGroup>
        <Link to="/profile" className={ROW_CLASSES}>
          <Avatar initials={readInitials(name)} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-label-default">{name}</span>
            <span className="truncate text-body-small text-muted-foreground">
              {t('admin.more.profileSummary', {
                role: t(account?.isOwner ? 'admin.team.ownerRole' : 'admin.more.memberRole'),
                account: account?.name ?? '',
              })}
            </span>
          </span>
          <Icon name="right" size={16} className="text-muted-foreground" />
        </Link>
      </RowGroup>
      {accounts.length > 1 && <AccountSwitcher />}
      <RowGroup>
        <LinkRow
          to="/stores"
          icon="store"
          title={t('admin.nav.stores')}
          subtitle={t('admin.more.storeCount', { count: open.length })}
        />
        {canSeeBilling && (
          <LinkRow to="/subscriptions" icon="receipt" title={t('admin.nav.subscriptions')} />
        )}
        <LinkRow to="/team" icon="users" title={t('admin.nav.team')} />
        {canSeeWarehouses && (
          <LinkRow to="/warehouses" icon="warehouse" title={t('admin.nav.warehouses')} />
        )}
        <LinkRow to="/activity" icon="clock" title={t('admin.activity.title')} />
      </RowGroup>
      <RowGroup>
        {storeId && (
          <LinkRow to={`/s/${storeId}/inventory`} icon="box" title={t('admin.nav.inventory')} />
        )}
        {storeId && (
          <LinkRow
            to={`/s/${storeId}/online-store`}
            icon="globe"
            title={t('admin.nav.onlineStore')}
          />
        )}
        {storeId && (
          <LinkRow to={`/s/${storeId}/settings`} icon="settings" title={t('admin.nav.settings')} />
        )}
        <button
          type="button"
          className={ROW_CLASSES}
          onClick={() => {
            setLocale(otherLocale);
          }}
        >
          <RowContent
            icon="languages"
            title={t('admin.more.language')}
            subtitle={t('admin.otherLanguage')}
            subtitleLang={otherLocale}
          />
        </button>
        <DarkThemeRow />
        <button
          type="button"
          className={ROW_CLASSES}
          disabled={logOut.isPending}
          onClick={() => {
            logOut.mutate();
          }}
        >
          <RowContent
            icon="logout"
            title={<span className="text-destructive">{t('admin.account.signOut')}</span>}
          />
        </button>
      </RowGroup>
    </div>
  );
}
