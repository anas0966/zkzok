/**
 * Plan & billing (Figma 39, P5-12, ADR-0035): the store's plan with its status, price, renewal
 * and what it uses of the plan's limits; what failed and how to pay it; a cancel or pause the
 * period's end will bring, and keeping the subscription instead; the upcoming bill with any
 * credit; the account's card (saved on the gateway's own page); and the store's invoices. The
 * gateway's page returns here with `?setup=…`, which saves the card. Those who may only view
 * see it all without the actions.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { formatDate } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Icon,
  Progress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@zkzok/ui';
import { useEffect, useRef } from 'react';
import {
  buildBillingQueryKey,
  requestCardSetupPage,
  requestStoreBilling,
  submitBillingCard,
  submitPaymentRetry,
  submitSubscriptionEnd,
  type BillingChargeRecord,
  type StoreBillingRecord,
} from './billing-api.ts';
import { buildProductStoreQuery } from './catalog-reads.ts';
import { ListStates } from './list-screen.tsx';
import { loadBillingCatalog, type BillingCatalog } from './messages.ts';
import { readRouteParam, readStoreIdParam } from './store-route.ts';
import { StoreSettingsLayout } from './store-settings-nav.tsx';

/** The bank refusals the screens name; any other is "the bank refused". */
const NAMED_DECLINES = [
  'card_declined',
  'insufficient_funds',
  'expired_card',
  'authentication_failed',
] as const;

/** A status badge's tone per subscription status. */
const STATUS_VARIANTS = {
  trial: 'info',
  active: 'success',
  pastDue: 'warning',
  locked: 'destructive',
  paused: 'secondary',
  cancelled: 'secondary',
} as const;

/**
 * Reads a bank refusal as one of the screens' messages.
 *
 * @param code - The gateway's decline code.
 * @returns The message key's last part.
 */
export function readDeclineKey(
  code: string | null | undefined,
): (typeof NAMED_DECLINES)[number] | 'other' {
  return NAMED_DECLINES.find((named) => named === code) ?? 'other';
}

/**
 * Calculates what share a plan's limit is used, for its bar.
 *
 * @param used - What the store uses.
 * @param limit - The plan's limit, or null for unlimited.
 * @returns The share, from 0 to 100 (0 when unlimited).
 */
export function calculateUsagePercent(used: number, limit: number | null): number {
  if (limit === null || limit <= 0) return 0;
  return Math.min(100, Math.round((used / limit) * 100));
}

/**
 * Screen 39 with its messages.
 *
 * @returns The page.
 */
export function BillingPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadBillingCatalog}>
      <BillingSettings />
    </I18nScope>
  );
}

/**
 * Gives the call that tells the owner what a charge did, as a toast (nothing when no charge
 * was made).
 *
 * @returns The call.
 */
function useChargeToast(): (
  charge: Pick<BillingChargeRecord, 'status' | 'declineCode'> | null,
) => void {
  const { t } = useI18n<BillingCatalog>();
  const { showToast } = useToast();
  return (charge) => {
    if (!charge) return;
    if (charge.status === 'succeeded') {
      showToast({ variant: 'success', title: t('admin.billing.paid') });
    } else if (charge.status === 'requiresAction') {
      showToast({ variant: 'info', title: t('admin.billing.needsAction') });
    } else {
      const reason = t(`admin.billing.decline.${readDeclineKey(charge.declineCode)}`);
      showToast({ variant: 'error', title: t('admin.billing.payFailed', { reason }) });
    }
  };
}

/**
 * The billing page.
 *
 * @returns The page.
 */
function BillingSettings(): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const showChargeToast = useChargeToast();
  const store = useQuery(buildProductStoreQuery(storeId));
  const key = buildBillingQueryKey(storeId);
  const billing = useQuery({ queryKey: key, queryFn: () => requestStoreBilling(storeId) });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: buildProductQueryKeyFor(storeId) });
  };
  const openCardPage = useMutation({
    mutationFn: () => requestCardSetupPage(storeId),
    onSuccess: (url) => {
      window.location.assign(url);
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.billing.error.save') });
    },
  });
  const saveCard = useMutation({
    mutationFn: (setupRef: string) => submitBillingCard(storeId, setupRef),
    onSuccess: async (saved) => {
      showToast({
        variant: 'success',
        title: t('admin.billing.saved', { last4: saved.card.last4 }),
      });
      showChargeToast(saved.charge);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.billing.error.setup') });
    },
  });
  const retry = useMutation({
    mutationFn: () => submitPaymentRetry(storeId),
    onSuccess: async (charge) => {
      showChargeToast(charge);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.billing.error.save') });
    },
  });
  const resume = useMutation({
    mutationFn: () => submitSubscriptionEnd(storeId, 'resume'),
    onSuccess: refresh,
    onError: () => {
      showToast({ variant: 'error', title: t('admin.billing.error.save') });
    },
  });

  // The gateway's page came back with a saved card: save it once, then drop it from the address.
  const searchParams: unknown = useSearch({ strict: false });
  const setupRef = readRouteParam(searchParams, 'setup') || null;
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!setupRef || handled.current === setupRef || !canEdit) return;
    handled.current = setupRef;
    saveCard.mutate(setupRef);
    void navigate({
      to: '/s/$storeId/settings/billing',
      params: { storeId },
      search: {},
      replace: true,
    });
  }, [setupRef, canEdit, saveCard, navigate, storeId]);

  const current = billing.data;
  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.billing.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.billing.description', { store: store.data?.name ?? '' })}
          </p>
        </div>
        {canEdit && (
          <Button asChild>
            <Link to="/s/$storeId/settings/billing/change" params={{ storeId }}>
              {t('admin.billing.changePlan')}
            </Link>
          </Button>
        )}
      </header>
      {store.data && !canEdit && <Alert variant="info" title={t('admin.billing.readOnly')} />}
      <ListStates
        messages="admin.billing"
        failed={Boolean(billing.error)}
        loaded={current !== undefined}
        empty={false}
        emptyIcon="receipt"
        onRetry={() => {
          void billing.refetch();
        }}
      >
        {current && (
          <>
            <DueNotice
              billing={current}
              canEdit={canEdit}
              paying={retry.isPending}
              onPay={() => {
                retry.mutate();
              }}
            />
            {(current.subscription.cancelAtPeriodEnd || current.subscription.pauseAtPeriodEnd) && (
              <Alert
                variant="warning"
                title={t(
                  current.subscription.pauseAtPeriodEnd
                    ? 'admin.billing.scheduled.pause'
                    : 'admin.billing.scheduled.cancel',
                  {
                    date: formatBillingDate(
                      locale,
                      current.subscription.periodEnd ?? current.subscription.trialEndsAt,
                    ),
                  },
                )}
              >
                {canEdit && (
                  <Button
                    variant="outline"
                    className="mt-2"
                    disabled={resume.isPending}
                    onClick={() => {
                      resume.mutate();
                    }}
                  >
                    {t('admin.billing.resume')}
                  </Button>
                )}
              </Alert>
            )}
            <PlanCard billing={current} storeId={storeId} canEdit={canEdit} />
            <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <UpcomingBill billing={current} />
              <Card>
                <div className="flex items-start justify-between gap-4 px-6 pt-6">
                  <h2 className="text-heading-h5">{t('admin.billing.card.title')}</h2>
                  {canEdit && (
                    <Button
                      variant="ghost"
                      disabled={openCardPage.isPending}
                      onClick={() => {
                        openCardPage.mutate();
                      }}
                    >
                      {current.card ? t('admin.billing.card.change') : t('admin.billing.card.add')}
                    </Button>
                  )}
                </div>
                <CardContent>
                  {current.card ? (
                    <div className="flex items-center gap-3">
                      <Badge variant="outline">{current.card.brand.toUpperCase()}</Badge>
                      <div className="flex flex-col">
                        <span dir="ltr" className="text-label-default">
                          {t('admin.billing.card.number', { last4: current.card.last4 })}
                        </span>
                        <span className="text-label-small text-muted-foreground">
                          {t('admin.billing.card.expires', {
                            month: String(current.card.expMonth).padStart(2, '0'),
                            year: String(current.card.expYear % 100).padStart(2, '0'),
                          })}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <p className="text-body-default text-muted-foreground">
                      {t('admin.billing.card.none')}
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
            <InvoicesCard billing={current} />
          </>
        )}
      </ListStates>
    </StoreSettingsLayout>
  );
}

/**
 * The query key of the store's context (its lock), refreshed once billing changes.
 *
 * @param storeId - The store.
 * @returns The key.
 */
function buildProductQueryKeyFor(storeId: string): unknown[] {
  return buildProductStoreQuery(storeId).queryKey;
}

/**
 * Formats a billing date ("Dec 12, 2026"), or nothing without one.
 *
 * @param locale - The admin's language.
 * @param value - The ISO date.
 * @returns The date.
 */
export function formatBillingDate(locale: 'en' | 'ar', value: string | null | undefined): string {
  return value ? formatDate(locale, new Date(value), { dateStyle: 'medium' }) : '';
}

/**
 * The open invoice, why it was not paid, and how to pay it.
 *
 * @param props - The billing, the access, and paying.
 * @param props.billing - The store's billing.
 * @param props.canEdit - Whether the person may pay.
 * @param props.paying - Whether a payment is on its way.
 * @param props.onPay - Pays now.
 * @returns The notice, or nothing when nothing is owed.
 */
function DueNotice({
  billing,
  canEdit,
  paying,
  onPay,
}: {
  readonly billing: StoreBillingRecord;
  readonly canEdit: boolean;
  readonly paying: boolean;
  readonly onPay: () => void;
}): React.JSX.Element | null {
  const { t, locale } = useI18n<BillingCatalog>();
  const invoice = billing.openInvoice;
  if (!invoice) return null;
  const actionUrl = billing.lastDecline?.actionUrl ?? null;
  return (
    <Alert variant="destructive" title={t('admin.billing.due.title')}>
      <p>
        {t('admin.billing.due.body', {
          number: invoice.number,
          amount: formatMinorAmount(locale, invoice.totalCents, 'USD'),
          reason: t(`admin.billing.decline.${readDeclineKey(billing.lastDecline?.declineCode)}`),
        })}
      </p>
      {canEdit && (
        <div className="mt-2 flex flex-wrap gap-2">
          {actionUrl && (
            <Button variant="outline" asChild>
              <a href={actionUrl}>{t('admin.billing.due.confirm')}</a>
            </Button>
          )}
          {billing.card && (
            <Button disabled={paying} onClick={onPay}>
              {t('admin.billing.due.retry')}
            </Button>
          )}
        </div>
      )}
    </Alert>
  );
}

/**
 * The plan: its name and status, price, renewal, and what the store uses of its limits.
 *
 * @param props - The billing, the store and the access.
 * @param props.billing - The store's billing.
 * @param props.storeId - The store.
 * @param props.canEdit - Whether the person may change the plan.
 * @returns The card.
 */
function PlanCard({
  billing,
  storeId,
  canEdit,
}: {
  readonly billing: StoreBillingRecord;
  readonly storeId: string;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const { subscription, plan, usage } = billing;
  const price = formatMinorAmount(locale, subscription.priceCents, 'USD');
  const name =
    subscription.planId === 'pause'
      ? t('admin.billing.status.paused')
      : t(`admin.setup.plan.name.${subscription.planId}`);
  const when =
    subscription.status === 'trial'
      ? t('admin.billing.trialEnds', { date: formatBillingDate(locale, subscription.trialEndsAt) })
      : subscription.periodEnd
        ? t(subscription.cancelAtPeriodEnd ? 'admin.billing.ends' : 'admin.billing.renews', {
            date: formatBillingDate(locale, subscription.periodEnd),
          })
        : '';
  const limits = [
    { label: t('admin.billing.usage.staffSeats'), used: usage.staffSeats, limit: plan.staffSeats },
    { label: t('admin.billing.usage.locations'), used: usage.locations, limit: plan.locations },
  ];
  return (
    <Card>
      <CardContent className="flex flex-col gap-5 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-md bg-primary text-primary-foreground">
              <Icon name="zap" size={20} />
            </span>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2">
                <h2 className="text-heading-h4">{name}</h2>
                <Badge variant={STATUS_VARIANTS[subscription.status]}>
                  {t(`admin.billing.status.${subscription.status}`)}
                </Badge>
              </div>
              <p className="text-body-default text-muted-foreground">
                {t(
                  subscription.period === 'yearly'
                    ? 'admin.billing.price.yearly'
                    : 'admin.billing.price.monthly',
                  { price },
                )}
                {when ? ` · ${when}` : ''}
              </p>
            </div>
          </div>
          {canEdit && subscription.period === 'monthly' && subscription.planId !== 'pause' && (
            <Button variant="outline" asChild>
              <Link
                to="/s/$storeId/settings/billing/change"
                params={{ storeId }}
                search={{ plan: subscription.planId, period: 'yearly' }}
              >
                {t('admin.billing.switchYearly', { percent: 20 })}
              </Link>
            </Button>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {limits.map((row) => (
            <div
              key={row.label}
              className="flex flex-col gap-2 rounded-md border border-border p-3"
            >
              <div className="flex items-center justify-between gap-2 text-label-default">
                <span className="text-muted-foreground">{row.label}</span>
                <span>
                  {row.limit === null
                    ? t('admin.billing.usage.unlimited', { used: row.used })
                    : t('admin.billing.usage.of', { used: row.used, limit: row.limit })}
                </span>
              </div>
              <Progress value={calculateUsagePercent(row.used, row.limit)} aria-label={row.label} />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The next bill: the plan's price, any credit, and the total, on the period's end.
 *
 * @param props - The billing.
 * @param props.billing - The store's billing.
 * @returns The card.
 */
function UpcomingBill({ billing }: { readonly billing: StoreBillingRecord }): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const { subscription } = billing;
  const date = subscription.status === 'trial' ? subscription.trialEndsAt : subscription.periodEnd;
  const closed = subscription.status === 'locked' || subscription.status === 'cancelled';
  const credit = Math.min(subscription.creditCents, subscription.priceCents);
  const formatUsd = (cents: number) => formatMinorAmount(locale, cents, 'USD');
  return (
    <Card>
      <CardHeader
        title={t('admin.billing.upcoming.title')}
        description={!closed && date ? formatBillingDate(locale, date) : undefined}
      />
      <CardContent>
        {closed || subscription.cancelAtPeriodEnd ? (
          <p className="text-body-default text-muted-foreground">
            {t('admin.billing.upcoming.none')}
          </p>
        ) : (
          <dl className="flex flex-col gap-2 text-body-default">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">
                {t('admin.billing.upcoming.plan', {
                  plan:
                    subscription.planId === 'pause'
                      ? t('admin.billing.status.paused')
                      : t(`admin.setup.plan.name.${subscription.planId}`),
                })}
              </dt>
              <dd>{formatUsd(subscription.priceCents)}</dd>
            </div>
            {credit > 0 && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{t('admin.billing.upcoming.credit')}</dt>
                <dd>{formatUsd(-credit)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-4 border-t border-border pt-2 text-label-default">
              <dt>{t('admin.billing.upcoming.total')}</dt>
              <dd>{formatUsd(subscription.priceCents - credit)}</dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The store's invoices, newest first.
 *
 * @param props - The billing.
 * @param props.billing - The store's billing.
 * @returns The card.
 */
function InvoicesCard({ billing }: { readonly billing: StoreBillingRecord }): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const tones = { paid: 'success', open: 'warning', void: 'secondary' } as const;
  return (
    <Card>
      <CardHeader title={t('admin.billing.invoices.title')} />
      <CardContent className="pt-2">
        {billing.invoices.length === 0 ? (
          <p className="text-body-default text-muted-foreground">
            {t('admin.billing.invoices.empty')}
          </p>
        ) : (
          <Table label={t('admin.billing.invoices.title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('admin.billing.invoices.number')}</TableHead>
                <TableHead>{t('admin.billing.invoices.date')}</TableHead>
                <TableHead className="text-end">{t('admin.billing.invoices.amount')}</TableHead>
                <TableHead>{t('admin.billing.invoices.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {billing.invoices.map((invoice) => {
                const status =
                  invoice.status === 'paid' || invoice.status === 'void' ? invoice.status : 'open';
                return (
                  <TableRow key={invoice.id}>
                    <TableCell dir="ltr" className="text-start">
                      {invoice.number}
                    </TableCell>
                    <TableCell>{formatBillingDate(locale, invoice.createdAt)}</TableCell>
                    <TableCell className="text-end">
                      {formatMinorAmount(locale, invoice.totalCents, 'USD')}
                    </TableCell>
                    <TableCell>
                      <Badge variant={tones[status]}>{t(`admin.billing.invoice.${status}`)}</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
