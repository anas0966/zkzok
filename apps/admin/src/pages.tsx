/**
 * The pages of the shell. Each section shows its empty state until its module arrives in
 * phase 1.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button, EmptyState, type IconName } from '@zkzok/ui';
import { RecentActivityCard } from './activity-page.tsx';
import type { AdminCatalog } from './messages.ts';
import { ACCOUNTS_QUERY_KEY, fetchMyAccounts } from './roles-api.ts';
import { STORES_QUERY_KEY } from './session.ts';
import { fetchMyStores } from './setup-api.ts';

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
 * Home: a welcome until the dashboard arrives, a way back into an unfinished setup (after
 * "Save & exit"), and for a member, what keeps them from their stores (two-factor asked by
 * their invitation, or no store given yet).
 *
 * @returns The page.
 */
export function HomePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const stores = useQuery({ queryKey: STORES_QUERY_KEY, queryFn: fetchMyStores });
  const accounts = useQuery({ queryKey: ACCOUNTS_QUERY_KEY, queryFn: fetchMyAccounts });
  const unfinished = stores.data?.find((store) => store.setupStep !== 'done');
  const heldBack = accounts.data?.find((account) => account.twoFactorSetupRequired);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('admin.home.title')}</h1>
        <p className="text-body-default text-muted-foreground">{t('admin.home.body')}</p>
      </div>
      {heldBack && (
        <Alert
          variant="warning"
          title={t('admin.home.twoFactorRequired', { account: heldBack.name })}
        >
          <Button variant="outline" className="mt-2" asChild>
            <Link to="/profile/two-factor">{t('admin.home.twoFactorAction')}</Link>
          </Button>
        </Alert>
      )}
      {!heldBack && stores.data?.length === 0 && (
        <Alert variant="info" title={t('admin.home.noStores')} />
      )}
      <RecentActivityCard />
      {unfinished && (
        <Alert variant="info" title={t('admin.home.continueSetup', { name: unfinished.name })}>
          <Button variant="outline" className="mt-2" asChild>
            <Link to="/setup">{t('admin.home.continueSetupAction')}</Link>
          </Button>
        </Alert>
      )}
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
