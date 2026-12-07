/**
 * The pages of the shell. Each section shows its empty state until its module arrives in
 * phase 1.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import { EmptyState, type IconName } from '@zkzok/ui';
import type { AdminCatalog } from './messages.ts';

/** Props of `SectionPlaceholder`. */
interface SectionPlaceholderProps {
  /** Icon in the empty state. */
  readonly icon: IconName;
  /** Message key of the title. */
  readonly titleKey: keyof AdminCatalog;
  /** Message key of the description. */
  readonly bodyKey: keyof AdminCatalog;
}

/**
 * A section with nothing in it yet.
 *
 * @param props - Icon and message keys.
 * @returns The empty state, centred.
 */
function SectionPlaceholder({
  icon,
  titleKey,
  bodyKey,
}: SectionPlaceholderProps): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState icon={icon} title={t(titleKey)} description={t(bodyKey)} />
    </div>
  );
}

/**
 * Home: a welcome until the dashboard arrives.
 *
 * @returns The page.
 */
export function HomePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <section className="flex flex-col gap-1">
      <h1 className="text-heading-h3">{t('admin.home.title')}</h1>
      <p className="text-body-default text-muted-foreground">{t('admin.home.body')}</p>
    </section>
  );
}

/**
 * Orders (phase 1).
 *
 * @returns The page.
 */
export function OrdersPage(): React.JSX.Element {
  return (
    <SectionPlaceholder
      icon="cart"
      titleKey="admin.orders.emptyTitle"
      bodyKey="admin.orders.emptyBody"
    />
  );
}

/**
 * Products (phase 1).
 *
 * @returns The page.
 */
export function ProductsPage(): React.JSX.Element {
  return (
    <SectionPlaceholder
      icon="tag"
      titleKey="admin.products.emptyTitle"
      bodyKey="admin.products.emptyBody"
    />
  );
}

/**
 * Customers (phase 1).
 *
 * @returns The page.
 */
export function CustomersPage(): React.JSX.Element {
  return (
    <SectionPlaceholder
      icon="users"
      titleKey="admin.customers.emptyTitle"
      bodyKey="admin.customers.emptyBody"
    />
  );
}

/**
 * Settings (phase 1).
 *
 * @returns The page.
 */
export function SettingsPage(): React.JSX.Element {
  return (
    <SectionPlaceholder
      icon="settings"
      titleKey="admin.settings.emptyTitle"
      bodyKey="admin.settings.emptyBody"
    />
  );
}
