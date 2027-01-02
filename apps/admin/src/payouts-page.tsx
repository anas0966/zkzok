/**
 * Payments & payouts (Figma 70, P5-07): where the store's money is. Each connected payment
 * app's balance and payouts, read live from its provider; the couriers' cash-on-delivery
 * collections, reported by the shipping apps (P5-08); bank transfers to confirm; and the
 * disputes, answered in the provider's dashboard. Payouts: view; confirming a transfer needs
 * orders: edit, the export payouts: export.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatCurrency, formatDate, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Icon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
  type IconName,
} from '@zkzok/ui';
import { buildProductQueryKey, LoadErrorAlert } from './catalog-shared.tsx';
import { CodRemittancesPanel, describeCodWaiting, useCodRemittances } from './cod-remittances.tsx';
import { buildCsv, downloadCsvFile } from './csv.ts';
import { loadSalesCatalog, type SalesCatalog } from './messages.ts';
import { submitOrderPayment } from './orders-api.ts';
import { buildOrderListQueryKey, requestStoreOrders } from './orders-list-api.ts';
import {
  buildStorePayoutsQueryKey,
  buildUnpaidTransfersQueryKey,
  requestStorePayouts,
  requestUnpaidTransfers,
  type PaymentAppPayoutsRecord,
  type ProviderDisputeRecord,
  type CodRemittanceRecord,
} from './payouts-api.ts';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './store-route.ts';

/** The day format of payouts and deadlines. */
const DAY_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/** Each payout state's badge. */
const PAYOUT_BADGES = {
  pending: 'secondary',
  inTransit: 'info',
  paid: 'success',
  failed: 'destructive',
  canceled: 'outline',
} as const;

/** Each dispute state's badge. */
const DISPUTE_BADGES = {
  needsResponse: 'destructive',
  underReview: 'warning',
  won: 'success',
  lost: 'outline',
  closed: 'outline',
} as const;

/** The bank transfers the tab lists at once. */
const TRANSFERS_PAGE = { tab: 'unpaid', paymentMethod: 'bank_transfer', pageSize: 25 } as const;

/** A dispute with the app it came from. */
type AppDispute = ProviderDisputeRecord & { readonly appName: string };

/**
 * Formats an amount in a currency's minor unit, whatever the currency (providers may hold
 * currencies the store does not sell in).
 *
 * @param locale - The admin's language.
 * @param amount - In minor units.
 * @param currency - The ISO currency.
 * @returns The amount, e.g. `JOD 52.000`.
 */
export function formatProviderAmount(
  locale: SupportedLocale,
  amount: number,
  currency: string,
): string {
  const digits =
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return formatCurrency(locale, amount / 10 ** digits, currency);
}

/**
 * Lists every app's disputes with the app's name.
 *
 * @param apps - The connected apps.
 * @returns The disputes, app by app.
 */
function listAppDisputes(apps: readonly PaymentAppPayoutsRecord[]): AppDispute[] {
  return apps.flatMap((app) =>
    (app.disputes ?? []).map((dispute) => ({ ...dispute, appName: app.appName })),
  );
}

/**
 * Lists the disputes still open (a response due, or under review), the nearest deadline
 * first.
 *
 * @param apps - The connected apps.
 * @returns The open disputes with their app.
 */
export function listOpenDisputes(apps: readonly PaymentAppPayoutsRecord[]): AppDispute[] {
  return listAppDisputes(apps)
    .filter((dispute) => dispute.status === 'needsResponse' || dispute.status === 'underReview')
    .sort((a, b) => (a.respondBy ?? '9999').localeCompare(b.respondBy ?? '9999'));
}

/**
 * The payouts page (70).
 *
 * @returns The page.
 */
export function PayoutsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadSalesCatalog}>
      <PayoutsScreen />
    </I18nScope>
  );
}

/**
 * One of the page's four summary cards.
 *
 * @param props - Its icon, title, figure and note, and an optional link.
 * @param props.icon - The icon.
 * @param props.title - The title.
 * @param props.value - The figure.
 * @param props.note - The line under it.
 * @param props.badge - A badge beside the title (test mode).
 * @returns The card.
 */
function SummaryCard({
  icon,
  title,
  value,
  note,
  badge,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly value: string;
  readonly note: React.ReactNode;
  readonly badge?: string | undefined;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="grid gap-2 pt-5">
        <span className="flex items-center justify-between gap-2 text-body-small text-muted-foreground">
          <span className="flex flex-wrap items-center gap-2">
            <span>{title}</span>
            {badge && <Badge variant="warning">{badge}</Badge>}
          </span>
          <Icon name={icon} size={16} />
        </span>
        <span className="text-heading-h3" dir="auto">
          {value}
        </span>
        <span className="text-body-small text-muted-foreground">{note}</span>
      </CardContent>
    </Card>
  );
}

/**
 * The page once its texts are here: the summary cards, the nearest dispute and the tabs.
 *
 * @returns The page.
 */
function PayoutsScreen(): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const readPermission = (area: string) => store.data?.permissions.find((row) => row.area === area);
  const canSeeOrders = hasAccess(readPermission('orders'), 'view');
  const payouts = useQuery({
    queryKey: buildStorePayoutsQueryKey(storeId),
    queryFn: () => requestStorePayouts(storeId),
  });
  const remittances = useCodRemittances(storeId);
  const codWaiting = describeCodWaiting(locale, remittances.data);
  const codCount = (remittances.data?.waiting ?? []).reduce((sum, row) => sum + row.count, 0);
  const transfers = useQuery({
    queryKey: buildUnpaidTransfersQueryKey(storeId),
    queryFn: () => requestUnpaidTransfers(storeId),
    enabled: canSeeOrders,
  });
  if (payouts.isError) {
    return (
      <section className="p-4 md:p-6">
        <LoadErrorAlert
          title={t('sales.payouts.error.load')}
          onRetry={() => {
            void payouts.refetch();
          }}
        />
      </section>
    );
  }
  const apps = payouts.data ?? [];
  const first = apps[0];
  const open = listOpenDisputes(apps);
  const due = open.find((dispute) => dispute.status === 'needsResponse' && dispute.respondBy);
  const transfer = transfers.data?.[0];
  const formatDay = (value: string) => formatDate(locale, new Date(value), DAY_FORMAT);
  const upcoming = first?.payouts
    ?.filter((payout) => payout.status === 'pending' || payout.status === 'inTransit')
    .sort((a, b) => a.arrivalDate.localeCompare(b.arrivalDate))[0];
  let appNote: React.ReactNode = t('sales.payouts.card.connect');
  if (first) {
    appNote = upcoming
      ? t('sales.payouts.card.nextPayout', {
          app: first.appName,
          date: formatDay(upcoming.arrivalDate),
        })
      : t('sales.payouts.card.noPayout');
    if (!first.available) {
      appNote = (
        <a
          href={first.dashboardUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="underline"
        >
          {t('sales.payouts.card.noRead', { app: first.appName })}
        </a>
      );
    }
  }
  return (
    <section className="grid grid-cols-1 gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('sales.payouts.title')}</h1>
          <p className="text-body-small text-muted-foreground">{t('sales.payouts.description')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasAccess(readPermission('payouts'), 'export') && (
            <Button
              variant="outline"
              onClick={() => {
                downloadPayoutsCsv(t, locale, apps);
              }}
            >
              <Icon name="dl" size={16} />
              {t('sales.payouts.export')}
            </Button>
          )}
          <Button asChild variant="outline">
            <Link to="/s/$storeId/settings/payments" params={{ storeId }}>
              <Icon name="settings" size={16} />
              {t('sales.payouts.settings')}
            </Link>
          </Button>
        </div>
      </header>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          icon="dollar"
          title={
            first
              ? t('sales.payouts.card.available', { app: first.appName })
              : t('sales.payouts.card.noApp')
          }
          badge={first?.mode === 'test' ? t('sales.payouts.testMode') : undefined}
          value={
            first?.available?.length
              ? first.available
                  .map((row) => formatProviderAmount(locale, row.amount, row.currency))
                  .join(' · ')
              : first
                ? '—'
                : t('sales.payouts.card.noAppValue')
          }
          note={appNote}
        />
        <SummaryCard
          icon="truck"
          title={t('sales.payouts.card.cod')}
          value={codWaiting ?? t('sales.payouts.card.codValue')}
          note={
            codWaiting
              ? t('sales.payouts.card.codWaiting', { count: codCount })
              : t('sales.payouts.card.codNote')
          }
        />
        {canSeeOrders && (
          <SummaryCard
            icon="receipt"
            title={t('sales.payouts.card.transfers')}
            value={
              transfer ? formatProviderAmount(locale, transfer.amount, transfer.currency) : '—'
            }
            note={t('sales.payouts.card.transfersNote', { count: transfer?.count ?? 0 })}
          />
        )}
        <SummaryCard
          icon="alert"
          title={t('sales.payouts.card.disputes')}
          value={t('sales.payouts.card.disputesValue', { count: open.length })}
          note={
            due?.respondBy
              ? t('sales.payouts.card.respondBy', { date: formatDay(due.respondBy) })
              : t('sales.payouts.card.noDisputes')
          }
        />
      </div>
      {due?.respondBy && (
        <Alert
          variant="destructive"
          title={t('sales.payouts.alert.title', {
            amount: formatProviderAmount(locale, due.amount, due.currency),
            app: due.appName,
          })}
        >
          <span className="flex flex-wrap items-center justify-between gap-3">
            {t('sales.payouts.alert.description', {
              reason: due.reason.replaceAll('_', ' ').toLowerCase(),
              app: due.appName,
              date: formatDay(due.respondBy),
            })}
            <Button asChild variant="outline">
              <a href={due.dashboardUrl} target="_blank" rel="noreferrer noopener">
                {t('sales.payouts.alert.respond')}
              </a>
            </Button>
          </span>
        </Alert>
      )}
      {apps
        .filter((app) => app.unavailable)
        .map((app) => (
          <Alert
            key={app.appId}
            variant="warning"
            title={t('sales.payouts.unavailable', { app: app.appName })}
          />
        ))}
      {/* The tabs open on the first app's payouts, so they wait for the reads. */}
      {payouts.data && (
        <PayoutsTabs
          storeId={storeId}
          apps={apps}
          canSeeOrders={canSeeOrders}
          canMarkPaid={hasAccess(readPermission('orders'), 'edit')}
          remittances={remittances.data}
        />
      )}
    </section>
  );
}

/**
 * Downloads every connected app's payouts as CSV (payouts: export).
 *
 * @param t - The section's translator.
 * @param locale - The admin's language.
 * @param apps - The connected apps.
 * @returns Nothing.
 */
function downloadPayoutsCsv(
  t: ReturnType<typeof useI18n<SalesCatalog>>['t'],
  locale: SupportedLocale,
  apps: readonly PaymentAppPayoutsRecord[],
): void {
  downloadCsvFile(
    'payouts.csv',
    buildCsv(
      [
        t('sales.payouts.column.app'),
        t('sales.payouts.column.date'),
        t('sales.payouts.column.status'),
        t('sales.payouts.column.amount'),
        t('sales.payouts.column.bank'),
      ],
      apps.flatMap((app) =>
        (app.payouts ?? []).map((payout) => [
          app.appName,
          payout.arrivalDate.slice(0, 10),
          t(`sales.payouts.status.${payout.status}`),
          formatProviderAmount(locale, payout.amount, payout.currency),
          payout.destination ?? '',
        ]),
      ),
    ),
  );
}

/**
 * The page's tabs: each app's payouts, the couriers' collections, the bank transfers and the
 * disputes.
 *
 * @param props - The store, its apps and what the member may do.
 * @param props.storeId - The store.
 * @param props.apps - The connected apps.
 * @param props.canSeeOrders - Whether the member sees orders (the transfers tab).
 * @param props.canMarkPaid - Whether the member may mark a transfer received.
 * @param props.remittances - The couriers' cash on delivery, if read.
 * @returns The tabs.
 */
function PayoutsTabs({
  storeId,
  apps,
  canSeeOrders,
  canMarkPaid,
  remittances,
}: {
  readonly storeId: string;
  readonly apps: readonly PaymentAppPayoutsRecord[];
  readonly canSeeOrders: boolean;
  readonly canMarkPaid: boolean;
  readonly remittances: CodRemittanceRecord | undefined;
}): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const disputes = listAppDisputes(apps);
  const formatDay = (value: string) => formatDate(locale, new Date(value), DAY_FORMAT);
  return (
    <Tabs defaultValue={apps[0] ? `payouts-${apps[0].appId}` : 'cod'}>
      <TabsList className="flex-wrap">
        {apps.map((app) => (
          <TabsTrigger key={app.appId} value={`payouts-${app.appId}`}>
            {t('sales.payouts.tab.payouts', { app: app.appName })}
          </TabsTrigger>
        ))}
        <TabsTrigger value="cod">{t('sales.payouts.tab.cod')}</TabsTrigger>
        {canSeeOrders && (
          <TabsTrigger value="transfers">{t('sales.payouts.tab.transfers')}</TabsTrigger>
        )}
        <TabsTrigger value="disputes">{t('sales.payouts.tab.disputes')}</TabsTrigger>
      </TabsList>
      {apps.map((app) => (
        <TabsContent key={app.appId} value={`payouts-${app.appId}`} className="pt-4">
          {app.payouts === null ? (
            <EmptyState
              icon="ext"
              title={t('sales.payouts.empty.noPayoutRead', { app: app.appName })}
              actions={
                <Button asChild variant="outline">
                  <a href={app.dashboardUrl} target="_blank" rel="noreferrer noopener">
                    {t('sales.payouts.empty.openDashboard', { app: app.appName })}
                  </a>
                </Button>
              }
            />
          ) : app.payouts.length === 0 ? (
            <EmptyState icon="dollar" title={t('sales.payouts.empty.payouts')} />
          ) : (
            <Table label={t('sales.payouts.tab.payouts', { app: app.appName })}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('sales.payouts.column.date')}</TableHead>
                  <TableHead>{t('sales.payouts.column.status')}</TableHead>
                  <TableHead className="text-end">{t('sales.payouts.column.amount')}</TableHead>
                  <TableHead>{t('sales.payouts.column.bank')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {app.payouts.map((payout) => (
                  <TableRow key={payout.id}>
                    <TableCell>{formatDay(payout.arrivalDate)}</TableCell>
                    <TableCell>
                      <Badge variant={PAYOUT_BADGES[payout.status]}>
                        {t(`sales.payouts.status.${payout.status}`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-end">
                      {formatProviderAmount(locale, payout.amount, payout.currency)}
                    </TableCell>
                    <TableCell dir="auto">{payout.destination ?? '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </TabsContent>
      ))}
      <TabsContent value="cod" className="pt-4">
        <CodRemittancesPanel storeId={storeId} remittances={remittances} />
      </TabsContent>
      {canSeeOrders && (
        <TabsContent value="transfers" className="pt-4">
          <TransfersPanel storeId={storeId} canMarkPaid={canMarkPaid} />
        </TabsContent>
      )}
      <TabsContent value="disputes" className="pt-4">
        {disputes.length === 0 ? (
          <EmptyState icon="ccheck" title={t('sales.payouts.empty.disputes')} />
        ) : (
          <Table label={t('sales.payouts.tab.disputes')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('sales.payouts.column.date')}</TableHead>
                <TableHead>{t('sales.payouts.column.status')}</TableHead>
                <TableHead>{t('sales.payouts.column.reason')}</TableHead>
                <TableHead className="text-end">{t('sales.payouts.column.amount')}</TableHead>
                <TableHead>{t('sales.payouts.column.respondBy')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('sales.payouts.column.app')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {disputes.map((dispute) => (
                <TableRow key={dispute.id}>
                  <TableCell>{formatDay(dispute.openedAt)}</TableCell>
                  <TableCell>
                    <Badge variant={DISPUTE_BADGES[dispute.status]}>
                      {t(`sales.payouts.dispute.${dispute.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>{dispute.reason.replaceAll('_', ' ').toLowerCase()}</TableCell>
                  <TableCell className="text-end">
                    {formatProviderAmount(locale, dispute.amount, dispute.currency)}
                  </TableCell>
                  <TableCell>{dispute.respondBy ? formatDay(dispute.respondBy) : '—'}</TableCell>
                  <TableCell>
                    <a
                      href={dispute.dashboardUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-label-default underline-offset-4 hover:underline"
                    >
                      {t('sales.payouts.dispute.open', { app: dispute.appName })}
                    </a>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TabsContent>
    </Tabs>
  );
}

/**
 * The bank transfers waiting for the merchant's check, each marked received once the money
 * is in the bank.
 *
 * @param props - The store and whether the member may mark an order paid.
 * @param props.storeId - The store.
 * @param props.canMarkPaid - Whether the member has orders: edit.
 * @returns The list.
 */
function TransfersPanel({
  storeId,
  canMarkPaid,
}: {
  readonly storeId: string;
  readonly canMarkPaid: boolean;
}): React.JSX.Element | null {
  const { t, locale } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const orders = useQuery({
    queryKey: buildOrderListQueryKey(storeId, TRANSFERS_PAGE),
    queryFn: () => requestStoreOrders(storeId, TRANSFERS_PAGE),
  });
  const markPaid = useMutation({
    mutationFn: (orderId: string) => submitOrderPayment(storeId, orderId),
    onSuccess: async (order) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: buildOrderListQueryKey(storeId) }),
        queryClient.invalidateQueries({ queryKey: buildUnpaidTransfersQueryKey(storeId) }),
      ]);
      showToast({
        variant: 'success',
        title: t('sales.payouts.received', { number: order.number }),
      });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.payouts.error.save') });
    },
  });
  if (!orders.data) return null;
  if (orders.data.items.length === 0) {
    return <EmptyState icon="receipt" title={t('sales.payouts.empty.transfers')} />;
  }
  return (
    <Table label={t('sales.payouts.tab.transfers')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('sales.payouts.column.order')}</TableHead>
          <TableHead>{t('sales.payouts.column.customer')}</TableHead>
          <TableHead>{t('sales.payouts.column.date')}</TableHead>
          <TableHead className="text-end">{t('sales.payouts.column.amount')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('sales.payouts.markReceived')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.data.items.map((order) => (
          <TableRow key={order.id}>
            <TableCell>
              <Link
                to="/s/$storeId/orders/$orderId"
                params={{ storeId, orderId: order.id }}
                className="text-label-default underline-offset-4 hover:underline"
              >
                #{order.number}
              </Link>
            </TableCell>
            <TableCell dir="auto">{order.customerName}</TableCell>
            <TableCell>{formatDate(locale, new Date(order.createdAt), DAY_FORMAT)}</TableCell>
            <TableCell className="text-end">
              {formatProviderAmount(locale, order.total, order.currency)}
            </TableCell>
            <TableCell>
              {canMarkPaid && (
                <Button
                  variant="outline"
                  disabled={markPaid.isPending}
                  onClick={() => {
                    markPaid.mutate(order.id);
                  }}
                >
                  {t('sales.payouts.markReceived')}
                </Button>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
