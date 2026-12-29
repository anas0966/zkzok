/**
 * The store settings' side list (Figma 39–42, 44 and 46): plan and billing (P5-12), payments
 * and checkout (P4-03b),
 * shipping (P4-03c), taxes (P4-03d, 43),
 * locations (P2-07), domains (P3-08b) and notifications (P4-09b, 47);
 * the other settings of the design join it with their tasks. Its texts are the admin's own,
 * so every settings page shows it whatever messages it loads.
 * @module admin
 */
import { Link } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Icon, type IconName } from '@zkzok/ui';
import type { ReactNode } from 'react';
import type { AdminCatalog } from './messages.ts';

/** The settings pages, in the design's order. */
const SETTINGS_PAGES: readonly {
  readonly to:
    | '/s/$storeId/settings/billing'
    | '/s/$storeId/settings/payments'
    | '/s/$storeId/settings/checkout'
    | '/s/$storeId/settings/shipping'
    | '/s/$storeId/settings/taxes'
    | '/s/$storeId/settings/locations'
    | '/s/$storeId/settings/domains'
    | '/s/$storeId/settings/notifications';
  readonly icon: IconName;
  readonly label:
    | 'admin.settingsNav.billing'
    | 'admin.settingsNav.payments'
    | 'admin.settingsNav.checkout'
    | 'admin.settingsNav.shipping'
    | 'admin.settingsNav.taxes'
    | 'admin.settingsNav.locations'
    | 'admin.settingsNav.domains'
    | 'admin.settingsNav.notifications';
}[] = [
  { to: '/s/$storeId/settings/billing', icon: 'receipt', label: 'admin.settingsNav.billing' },
  { to: '/s/$storeId/settings/payments', icon: 'card', label: 'admin.settingsNav.payments' },
  { to: '/s/$storeId/settings/checkout', icon: 'cart', label: 'admin.settingsNav.checkout' },
  { to: '/s/$storeId/settings/shipping', icon: 'truck', label: 'admin.settingsNav.shipping' },
  { to: '/s/$storeId/settings/taxes', icon: 'percent', label: 'admin.settingsNav.taxes' },
  { to: '/s/$storeId/settings/locations', icon: 'warehouse', label: 'admin.settingsNav.locations' },
  { to: '/s/$storeId/settings/domains', icon: 'globe', label: 'admin.settingsNav.domains' },
  {
    to: '/s/$storeId/settings/notifications',
    icon: 'bell',
    label: 'admin.settingsNav.notifications',
  },
];

/**
 * The store's settings navigation; the router marks the current page.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The navigation.
 */
export function StoreSettingsNav({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <nav aria-label={t('admin.settingsNav.label')} className="flex flex-col gap-0.5">
      {SETTINGS_PAGES.map((page) => (
        <Link
          key={page.to}
          to={page.to}
          params={{ storeId }}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-label-default outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-[status=active]:bg-muted"
        >
          <Icon name={page.icon} size={16} />
          {t(page.label)}
        </Link>
      ))}
    </nav>
  );
}

/**
 * A settings page's layout: the side list, then the page (stacked on phones).
 *
 * @param props - The store and the page.
 * @param props.storeId - The store.
 * @param props.children - The page's content.
 * @returns The layout.
 */
export function StoreSettingsLayout({
  storeId,
  children,
}: {
  readonly storeId: string;
  readonly children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <StoreSettingsNav storeId={storeId} />
      <section className="flex min-w-0 flex-col gap-6">{children}</section>
    </div>
  );
}
