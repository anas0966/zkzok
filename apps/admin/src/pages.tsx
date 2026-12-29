/**
 * The pages of the shell: the account notices, a store closed for its subscription (78), home,
 * not found, and the route error.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Button, EmptyState } from '@zkzok/ui';
import { buildProductStoreQuery } from './catalog-reads.ts';
import type { AdminCatalog } from './messages.ts';
import { readStoreIdParam } from './store-route.ts';
import { MY_STORES_QUERY, MY_ACCOUNTS_QUERY } from './session.ts';

/**
 * What keeps a member from their stores, on every page of the admin: two-factor asked by
 * their invitation, or no store given yet.
 *
 * @returns The notices, or nothing.
 */
export function AccountNotices(): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const stores = useQuery(MY_STORES_QUERY);
  const accounts = useQuery(MY_ACCOUNTS_QUERY);
  const heldBack = accounts.data?.find((account) => account.twoFactorSetupRequired);
  if (!heldBack && stores.data?.length !== 0) return null;
  return (
    <>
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
    </>
  );
}

/**
 * A store closed for its subscription (Figma 78, P5-12), on every page of the store: its
 * storefront shows "back soon" and its checkout is closed, until a plan or a payment opens it.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The banner, or nothing while the store is open.
 */
export function StoreClosedNotice({
  storeId,
}: {
  readonly storeId: string;
}): React.JSX.Element | null {
  const { t } = useI18n<AdminCatalog>();
  const store = useQuery(buildProductStoreQuery(storeId));
  const reason = store.data?.lockReason;
  if (!store.data || !reason) return null;
  return (
    <Alert variant="destructive" title={t('admin.closed.banner', { store: store.data.name })}>
      <Button className="mt-2" asChild>
        <Link
          to={
            reason === 'unpaid'
              ? '/s/$storeId/settings/billing'
              : '/s/$storeId/settings/billing/change'
          }
          params={{ storeId }}
        >
          {reason === 'unpaid' ? t('admin.closed.pay') : t('admin.closed.choosePlan')}
        </Link>
      </Button>
    </Alert>
  );
}

/**
 * The home of a store closed for its subscription (78): why, that nothing is lost, and the way
 * back.
 *
 * @param props - The store's id, name and why it closed.
 * @param props.storeId - The store.
 * @param props.name - Its name.
 * @param props.reason - Why it closed.
 * @returns The panel.
 */
function StoreClosedHome({
  storeId,
  name,
  reason,
}: {
  readonly storeId: string;
  readonly name: string;
  readonly reason: 'trialEnded' | 'unpaid' | 'cancelled' | 'paused';
}): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState
        icon="clock"
        title={t(`admin.closed.title.${reason}`)}
        description={t(reason === 'unpaid' ? 'admin.closed.bodyUnpaid' : 'admin.closed.body', {
          store: name,
        })}
        actions={
          <Button asChild>
            <Link
              to={
                reason === 'unpaid'
                  ? '/s/$storeId/settings/billing'
                  : '/s/$storeId/settings/billing/change'
              }
              params={{ storeId }}
            >
              {reason === 'unpaid' ? t('admin.closed.pay') : t('admin.closed.choosePlan')}
            </Link>
          </Button>
        }
      />
    </div>
  );
}

/**
 * A store's home: a welcome until the dashboard arrives, and a way back into an unfinished
 * setup (after "Save & exit").
 *
 * @returns The page.
 */
export function HomePage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const store = useQuery({ ...buildProductStoreQuery(storeId), enabled: storeId !== '' });
  const stores = useQuery(MY_STORES_QUERY);
  if (store.data?.lockReason) {
    return (
      <StoreClosedHome storeId={storeId} name={store.data.name} reason={store.data.lockReason} />
    );
  }
  const unfinished = stores.data?.find((store) => store.setupStep !== 'done');
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('admin.home.title')}</h1>
        <p className="text-body-default text-muted-foreground">{t('admin.home.body')}</p>
      </div>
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
 * "Not found": an unknown address, or a store the person cannot see (never revealing which).
 *
 * @returns The page.
 */
export function NotFoundPage(): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState
        icon="search"
        title={t('admin.notFound.title')}
        description={t('admin.notFound.body')}
        actions={
          <Button variant="outline" asChild>
            <Link to="/stores">{t('admin.notFound.action')}</Link>
          </Button>
        }
      />
    </div>
  );
}

/**
 * A page that failed to load: says so, without internals, and offers a retry.
 *
 * @param props - The router's reset callback.
 * @returns The page.
 */
export function RouteErrorPage({ reset }: { readonly reset: () => void }): React.JSX.Element {
  const { t } = useI18n<AdminCatalog>();
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <EmptyState
        icon="alert"
        title={t('admin.error.title')}
        description={t('admin.error.body')}
        actions={
          <Button variant="outline" icon="refresh" onClick={reset}>
            {t('admin.error.retry')}
          </Button>
        }
      />
    </div>
  );
}
