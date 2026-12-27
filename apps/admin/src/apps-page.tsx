/**
 * The apps screens (P5-02): the App Store (24) with search and categories, an app's page
 * with its install dialog (25), and the installed apps (108) with their access, a wider
 * request to approve, and removal. Installing and changing need settings: edit.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { normalizeSearchText } from '@zkzok/core/catalog/rules';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatCurrency, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  Skeleton,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import {
  buildStoreAppsQueryKey,
  requestStoreApps,
  submitAppAccessApproval,
  submitAppInstall,
  submitAppUninstall,
  type AppAccessRecord,
  type AppListingRecord,
  type StoreAppEntry,
} from './apps-api.ts';
import { buildProductQueryKey, LoadErrorAlert } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { ListSearchField } from './list-search.tsx';
import { loadAppsCatalog, type AppsCatalog } from './messages.ts';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { SegmentedChoice } from './segmented-choice.tsx';
import { readRouteParam, readStoreIdParam } from './store-route.ts';

/** The App Store's category filter: every app, or one category. */
const CATEGORY_FILTERS = ['all', 'payments', 'shipping'] as const;
type CategoryFilter = (typeof CATEGORY_FILTERS)[number];

/** What every apps screen reads: the store (its name and the member's access) and the apps. */
interface AppsScreenData {
  readonly storeId: string;
  readonly storeName: string;
  readonly canEdit: boolean;
  readonly apps: readonly StoreAppEntry[] | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
}

/**
 * Reads the store and its apps for an apps screen.
 *
 * @returns The store's name, whether the member may install, and the apps.
 */
function useAppsScreen(): AppsScreenData {
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const apps = useQuery({
    queryKey: buildStoreAppsQueryKey(storeId),
    queryFn: () => requestStoreApps(storeId),
  });
  return {
    storeId,
    storeName: store.data?.name ?? '',
    canEdit: hasAccess(
      store.data?.permissions.find((row) => row.area === 'settings'),
      'edit',
    ),
    apps: apps.data,
    failed: apps.isError,
    retry: () => {
      void apps.refetch();
    },
  };
}

/** An app's text key: its summary on the cards, its description on its page. */
type AppTextKey = Extract<keyof AppsCatalog, `apps.app.${string}`>;

/**
 * Reads an app's text: the catalog's ids have their texts in the section's messages (checked
 * by the admin's tests for every app).
 *
 * @param t - The section's translator.
 * @param appId - The app.
 * @param part - `summary` or `about`.
 * @returns The text.
 */
export function readAppText(
  t: ReturnType<typeof useI18n<AppsCatalog>>['t'],
  appId: string,
  part: 'summary' | 'about',
): string {
  return t(`apps.app.${appId}.${part}` as AppTextKey);
}

/**
 * Formats a plan's price: free, or a monthly amount in USD (the store's bill, P5-12).
 *
 * @param t - The section's translator.
 * @param locale - The admin's language.
 * @param monthlyPriceUsd - The price.
 * @returns The price text.
 */
function formatAppPlanPrice(
  t: ReturnType<typeof useI18n<AppsCatalog>>['t'],
  locale: SupportedLocale,
  monthlyPriceUsd: number,
): string {
  if (monthlyPriceUsd === 0) return t('apps.price.free');
  return t('apps.price.monthly', { price: formatCurrency(locale, monthlyPriceUsd, 'USD') });
}

/**
 * Lists access as text: "Orders (write), Customers (read)" (108's "Can access").
 *
 * @param t - The section's translator.
 * @param locale - The admin's language.
 * @param access - The access.
 * @returns The list, joined for the language.
 */
function formatAppAccessList(
  t: ReturnType<typeof useI18n<AppsCatalog>>['t'],
  locale: SupportedLocale,
  access: readonly AppAccessRecord[],
): string {
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    access.map(
      (item) => `${t(`apps.area.${item.area}`)} (${t(`apps.level.${readAppAccessLevel(item)}`)})`,
    ),
  );
}

/**
 * Reads an access item's level as an app asks it: read or write (never "none").
 *
 * @param access - The access item.
 * @returns `view` or `edit`.
 */
function readAppAccessLevel(access: AppAccessRecord): 'view' | 'edit' {
  return access.level === 'edit' ? 'edit' : 'view';
}

/**
 * An app's icon: its first letter (the design's mark, in the design system's colours).
 *
 * @param props - The app's name.
 * @param props.name - The name.
 * @returns The icon.
 */
export function AppIcon({ name }: { readonly name: string }): React.JSX.Element {
  return <Avatar initials={name.slice(0, 1)} size="lg" />;
}

/**
 * What an app asks of the store, one row per area (25's dialog and page, 108's review).
 *
 * @param props - The access.
 * @param props.access - The rows.
 * @returns The list.
 */
function AppAccessRows({
  access,
}: {
  readonly access: readonly AppAccessRecord[];
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {access.map((item) => {
        const level = readAppAccessLevel(item);
        return (
          <li key={`${item.area}-${level}`} className="flex items-center gap-3 p-3">
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-label-default">{t(`apps.access.${item.area}.${level}`)}</span>
              <span className="text-body-small text-muted-foreground">
                {t(`apps.access.${item.area}.description`)}
              </span>
            </span>
            <Badge variant="outline">{t(`apps.level.${level}`)}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The loading and failure states of an apps screen.
 *
 * @param props - Whether the read failed, and how to retry.
 * @param props.failed - The read failed.
 * @param props.retry - Reads again.
 * @returns The state.
 */
function AppsLoadState({
  failed,
  retry,
}: {
  readonly failed: boolean;
  readonly retry: () => void;
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  return (
    <section className="grid gap-4 p-4 md:p-6">
      {failed ? (
        <LoadErrorAlert title={t('apps.error.load')} onRetry={retry} />
      ) : (
        <Skeleton className="h-40 w-full" />
      )}
    </section>
  );
}

/**
 * The App Store (24).
 *
 * @returns The page.
 */
export function AppsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadAppsCatalog}>
      <AppStoreScreen />
    </I18nScope>
  );
}

/**
 * The App Store: search, categories and the apps' cards.
 *
 * @returns The page.
 */
function AppStoreScreen(): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const { storeId, storeName, apps, failed, retry } = useAppsScreen();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  if (!apps) return <AppsLoadState failed={failed} retry={retry} />;
  const query = normalizeSearchText(search.trim().toLowerCase());
  const shown = apps.filter(({ listing }) => {
    if (category !== 'all' && listing.category !== category) return false;
    if (!query) return true;
    const text = `${listing.name} ${readAppText(t, listing.id, 'summary')}`.toLowerCase();
    return normalizeSearchText(text).includes(query);
  });
  const installedCount = apps.filter((app) => app.installation).length;
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('apps.store.title')}</h1>
          <p className="text-body-small text-muted-foreground">
            {t('apps.store.subtitle', { store: storeName })}
          </p>
        </div>
        <Button variant="outline" icon="blocks" asChild>
          <Link to="/s/$storeId/apps/installed" params={{ storeId }}>
            {t('apps.store.installed', { count: installedCount })}
          </Link>
        </Button>
      </header>
      <ListSearchField
        label={t('apps.store.search')}
        placeholder={t('apps.store.search')}
        value={search}
        onChange={setSearch}
      />
      <div className="max-w-full overflow-x-auto">
        <SegmentedChoice
          label={t('apps.store.title')}
          options={CATEGORY_FILTERS.map((value) => ({
            value,
            label: t(`apps.category.${value}`),
          }))}
          value={category}
          onChange={setCategory}
        />
      </div>
      {shown.length === 0 ? (
        <EmptyState
          icon="search"
          title={t('apps.store.empty.title')}
          description={t('apps.store.empty.body')}
        />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map(({ listing, installation }) => (
            <li key={listing.id}>
              <Link
                to="/s/$storeId/apps/$appId"
                params={{ storeId, appId: listing.id }}
                className="flex h-full gap-3 rounded-xl border border-border bg-card p-4 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <AppIcon name={listing.name} />
                <span className="grid min-w-0 flex-1 gap-1">
                  <span className="text-label-large">{listing.name}</span>
                  <span className="text-body-small text-muted-foreground">
                    {readAppText(t, listing.id, 'summary')}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-body-small text-muted-foreground">
                    <span>
                      {t('apps.byPlatform')} ·{' '}
                      {formatAppPlanPrice(t, locale, listing.plans[0]?.monthlyPriceUsd ?? 0)}
                    </span>
                    {installation && <Badge variant="success">{t('apps.badge.installed')}</Badge>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * An app's page with its install dialog (25).
 *
 * @returns The page.
 */
export function AppPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadAppsCatalog}>
      <AppDetailsScreen />
    </I18nScope>
  );
}

/**
 * An app's page: what it does, what it can access, its pricing, and installing it.
 *
 * @returns The page.
 */
function AppDetailsScreen(): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const appId = readRouteParam(useParams({ strict: false }) as unknown, 'appId');
  const { storeId, storeName, canEdit, apps, failed, retry } = useAppsScreen();
  const [installing, setInstalling] = useState(false);
  if (!apps) return <AppsLoadState failed={failed} retry={retry} />;
  const entry = apps.find((app) => app.listing.id === appId);
  if (!entry) {
    return (
      <section className="grid gap-4 p-4 md:p-6">
        <EmptyState icon="blocks" title={t('apps.store.empty.title')} />
      </section>
    );
  }
  const { listing, installation } = entry;
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <Link
        to="/s/$storeId/apps"
        params={{ storeId }}
        className="text-body-small text-muted-foreground hover:text-foreground"
      >
        {t('apps.details.back')}
      </Link>
      <header className="flex flex-wrap items-center gap-4">
        <AppIcon name={listing.name} />
        <div className="grid min-w-0 flex-1 gap-1">
          <h1 className="text-heading-h3">{listing.name}</h1>
          <p className="text-body-small text-muted-foreground">{t('apps.byPlatform')}</p>
        </div>
        {installation ? (
          <Badge variant="success">{t('apps.badge.installed')}</Badge>
        ) : (
          canEdit && (
            <Button
              onClick={() => {
                setInstalling(true);
              }}
            >
              {t('apps.details.install')}
            </Button>
          )
        )}
      </header>
      {installation && (
        <Alert variant="info" title={t('apps.details.installedNote', { store: storeName })}>
          <Link
            to="/s/$storeId/apps/installed"
            params={{ storeId }}
            className="text-label-default underline"
          >
            {t('apps.details.manage')}
          </Link>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={t('apps.details.about')} />
          <CardContent className="grid gap-4">
            <p className="text-body-default">{readAppText(t, listing.id, 'about')}</p>
            <h2 className="text-label-large">{t('apps.details.access')}</h2>
            <AppAccessRows access={listing.access} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader title={t('apps.details.pricing')} />
          <CardContent>
            <ul className="grid gap-2">
              {listing.plans.map((plan) => (
                <li key={plan.id} className="rounded-lg border border-border p-3 text-label-large">
                  {formatAppPlanPrice(t, locale, plan.monthlyPriceUsd)}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>
      {installing && (
        <InstallAppDialog
          storeId={storeId}
          storeName={storeName}
          listing={listing}
          onClose={() => {
            setInstalling(false);
          }}
        />
      )}
    </section>
  );
}

/**
 * The install dialog (25): the store, what the app can access, its plan and billing.
 *
 * @param props - The store, the app and how to close.
 * @param props.storeId - The store.
 * @param props.storeName - Its name.
 * @param props.listing - The app.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function InstallAppDialog({
  storeId,
  storeName,
  listing,
  onClose,
}: {
  readonly storeId: string;
  readonly storeName: string;
  readonly listing: AppListingRecord;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const plan = listing.plans[0];
  const install = useMutation({
    mutationFn: () => submitAppInstall(storeId, listing.id, plan?.id ?? ''),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildStoreAppsQueryKey(storeId) });
      showToast({ variant: 'success', title: t('apps.install.done', { app: listing.name }) });
      onClose();
    },
    onError: (error) => {
      const unverified =
        error instanceof GraphqlRequestError && error.code === 'VERIFICATION_REQUIRED';
      showToast({
        variant: 'error',
        title: t(unverified ? 'apps.error.verificationRequired' : 'apps.error.save'),
      });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={t('apps.install.title', { app: listing.name })}
        description={t('apps.install.description')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              {t('apps.install.cancel')}
            </Button>
            <Button
              disabled={install.isPending}
              onClick={() => {
                install.mutate();
              }}
            >
              {t('apps.install.confirm')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <p className="grid gap-1">
            <span className="text-label-default">{t('apps.install.in')}</span>
            <span className="text-body-default">{storeName}</span>
          </p>
          <AppAccessRows access={listing.access} />
          <p className="grid gap-1">
            <span className="text-label-default">{t('apps.install.plan')}</span>
            <span className="text-body-default">
              {formatAppPlanPrice(t, locale, plan?.monthlyPriceUsd ?? 0)}
            </span>
          </p>
          <div className="grid gap-1 rounded-lg border border-border p-3">
            <span className="text-label-default">{t('apps.install.billing.title')}</span>
            <span className="text-body-small text-muted-foreground">
              {t('apps.install.billing.body', { store: storeName })}
            </span>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The installed apps (108).
 *
 * @returns The page.
 */
export function InstalledAppsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadAppsCatalog}>
      <InstalledAppsScreen />
    </I18nScope>
  );
}

/**
 * The installed apps: each with what it can access, a wider request to review, and removal.
 *
 * @returns The page.
 */
function InstalledAppsScreen(): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const { storeId, storeName, canEdit, apps, failed, retry } = useAppsScreen();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [reviewing, setReviewing] = useState<StoreAppEntry | null>(null);
  const [removing, setRemoving] = useState<AppListingRecord | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: buildStoreAppsQueryKey(storeId) });
  const approve = useMutation({
    mutationFn: (appId: string) => submitAppAccessApproval(storeId, appId),
    onSuccess: async (appId) => {
      await refresh();
      const name = apps?.find((app) => app.listing.id === appId)?.listing.name ?? appId;
      showToast({ variant: 'success', title: t('apps.review.done', { app: name }) });
      setReviewing(null);
    },
    onError: () => {
      showToast({ variant: 'error', title: t('apps.error.save') });
    },
  });
  const uninstall = useMutation({
    mutationFn: (appId: string) => submitAppUninstall(storeId, appId),
    onSuccess: async (appId) => {
      await refresh();
      const name = apps?.find((app) => app.listing.id === appId)?.listing.name ?? appId;
      showToast({ variant: 'success', title: t('apps.uninstall.done', { app: name }) });
      setRemoving(null);
    },
    onError: () => {
      showToast({ variant: 'error', title: t('apps.error.save') });
    },
  });
  if (!apps) return <AppsLoadState failed={failed} retry={retry} />;
  const installed = apps.filter((app) => app.installation);
  const waiting = installed.filter((app) => (app.installation?.missingAccess.length ?? 0) > 0);
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('apps.installed.title')}</h1>
          <p className="text-body-small text-muted-foreground">
            {t('apps.installed.summary', { count: installed.length, store: storeName })}
          </p>
        </div>
        <Button icon="blocks" asChild>
          <Link to="/s/$storeId/apps" params={{ storeId }}>
            {t('apps.installed.appStore')}
          </Link>
        </Button>
      </header>
      {installed.length === 0 ? (
        <EmptyState
          icon="blocks"
          title={t('apps.installed.empty.title')}
          description={t('apps.installed.empty.body')}
        />
      ) : (
        <ul className="grid gap-3">
          {installed.map((entry) => {
            const { listing } = entry;
            const plan = listing.plans.find((item) => item.id === entry.installation?.planId);
            const missing = (entry.installation?.missingAccess.length ?? 0) > 0;
            return (
              <li
                key={listing.id}
                className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4"
              >
                <AppIcon name={listing.name} />
                <div className="grid min-w-0 flex-1 gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-label-large">{listing.name}</span>
                    <Badge variant="outline">
                      {formatAppPlanPrice(t, locale, plan?.monthlyPriceUsd ?? 0)}
                    </Badge>
                    {missing && <Badge variant="warning">{t('apps.installed.updated')}</Badge>}
                  </span>
                  <span className="text-body-small text-muted-foreground">
                    {t('apps.installed.canAccess', {
                      list: formatAppAccessList(t, locale, entry.installation?.grantedAccess ?? []),
                    })}
                  </span>
                </div>
                {canEdit && missing && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setReviewing(entry);
                    }}
                  >
                    {t('apps.installed.review')}
                  </Button>
                )}
                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        icon="more"
                        variant="ghost"
                        label={t('apps.installed.more', { app: listing.name })}
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        icon="trash"
                        destructive
                        onSelect={() => {
                          setRemoving(listing);
                        }}
                      >
                        {t('apps.installed.uninstall')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {waiting.map((entry) => (
        <Alert
          key={entry.listing.id}
          variant="warning"
          title={t('apps.installed.wants.title', { app: entry.listing.name })}
        >
          {t('apps.installed.wants.body', {
            list: formatAppAccessList(t, locale, entry.installation?.missingAccess ?? []),
          })}
        </Alert>
      ))}
      {reviewing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewing(null);
          }}
        >
          <DialogContent
            title={t('apps.review.title', { app: reviewing.listing.name })}
            description={t('apps.review.description')}
            closeLabel={t('common.close')}
            footer={
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setReviewing(null);
                  }}
                >
                  {t('apps.install.cancel')}
                </Button>
                <Button
                  disabled={approve.isPending}
                  onClick={() => {
                    approve.mutate(reviewing.listing.id);
                  }}
                >
                  {t('apps.review.approve')}
                </Button>
              </>
            }
          >
            <AppAccessRows access={reviewing.installation?.missingAccess ?? []} />
          </DialogContent>
        </Dialog>
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t('apps.uninstall.title', { app: removing?.name ?? '' })}
        description={t('apps.uninstall.body', { store: storeName })}
        confirmLabel={t('apps.uninstall.confirm')}
        pending={uninstall.isPending}
        onConfirm={() => {
          if (removing) uninstall.mutate(removing.id);
        }}
      />
    </section>
  );
}
