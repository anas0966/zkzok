/**
 * Change plan (Figma 92, P5-12): the three plans with the current and the chosen one, the
 * billing period, what the chosen plan asks the store to remove first (its staff seats and
 * locations; nothing is deleted), the server's preview of what is due today and after, the
 * switch, and cancelling or pausing at the period's end instead.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Icon,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import {
  buildBillingQueryKey,
  requestBillingPlans,
  requestPlanChangePreview,
  requestStoreBilling,
  submitPlanChange,
  submitSubscriptionEnd,
  type BillingPeriod,
  type BillingPlanRecord,
  type SubscribablePlan,
} from './billing-api.ts';
import { formatBillingDate } from './billing-page.tsx';
import { buildProductStoreQuery } from './catalog-reads.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadBillingCatalog, type BillingCatalog } from './messages.ts';
import { readRouteParam, readStoreIdParam } from './store-route.ts';

/** The plans a store may choose. */
const PLAN_IDS: readonly SubscribablePlan[] = ['basic', 'pro', 'advanced'];

/**
 * Reads a plan from the address, when it names one.
 *
 * @param value - The `plan` search value.
 * @returns The plan, or null.
 */
export function readPlanParam(value: unknown): SubscribablePlan | null {
  return PLAN_IDS.find((plan) => plan === value) ?? null;
}

/**
 * Screen 92 with its messages.
 *
 * @returns The page.
 */
export function PlanChangePage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadBillingCatalog}>
      <PlanChange />
    </I18nScope>
  );
}

/**
 * The change plan page.
 *
 * @returns The page.
 */
function PlanChange(): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const searchParams: unknown = useSearch({ strict: false });
  const search = {
    plan: readRouteParam(searchParams, 'plan'),
    period: readRouteParam(searchParams, 'period'),
  };
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const store = useQuery(buildProductStoreQuery(storeId));
  const billing = useQuery({
    queryKey: buildBillingQueryKey(storeId),
    queryFn: () => requestStoreBilling(storeId),
  });
  const plans = useQuery({ queryKey: ['billing-plans'], queryFn: requestBillingPlans });
  const subscription = billing.data?.subscription;
  const currentPlan = readPlanParam(subscription?.planId);
  const [chosenPlan, setChosenPlan] = useState<SubscribablePlan | null>(readPlanParam(search.plan));
  const [chosenPeriod, setChosenPeriod] = useState<BillingPeriod | null>(
    search.period === 'yearly' || search.period === 'monthly' ? search.period : null,
  );
  const plan = chosenPlan ?? currentPlan ?? 'pro';
  const period = chosenPeriod ?? subscription?.period ?? 'monthly';
  const unchanged = plan === currentPlan && period === subscription?.period;
  const preview = useQuery({
    queryKey: ['billing-preview', storeId, plan, period],
    queryFn: () => requestPlanChangePreview(storeId, plan, period),
    enabled: billing.data !== undefined && !unchanged,
  });
  const [pause, setPause] = useState(false);
  const planName = (id: string) =>
    id === 'pause'
      ? t('admin.billing.status.paused')
      : t(`admin.setup.plan.name.${id as SubscribablePlan}`);
  const formatUsd = (cents: number) => formatMinorAmount(locale, cents, 'USD');
  const navigateToBilling = async () => {
    await queryClient.invalidateQueries({ queryKey: buildBillingQueryKey(storeId) });
    await queryClient.invalidateQueries({ queryKey: buildProductStoreQuery(storeId).queryKey });
    await navigate({ to: '/s/$storeId/settings/billing', params: { storeId } });
  };
  const change = useMutation({
    mutationFn: () => submitPlanChange(storeId, plan, period),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.change.changed', { plan: planName(plan) }) });
      await navigateToBilling();
    },
    onError: (error) => {
      const code = error instanceof GraphqlRequestError ? error.code : null;
      const title =
        code === 'PLAN_LIMIT'
          ? t('admin.change.error.limit', { plan: planName(plan) })
          : code === 'PAYMENT_FAILED'
            ? t('admin.change.error.payment')
            : code === 'NO_PAYMENT_METHOD'
              ? t('admin.change.error.noCard')
              : t('admin.billing.error.save');
      showToast({ variant: 'error', title });
    },
  });
  const end = useMutation({
    mutationFn: () => submitSubscriptionEnd(storeId, pause ? 'pause' : 'cancel'),
    onSuccess: async () => {
      showToast({
        variant: 'success',
        title: t('admin.change.cancel.done', { date: formatBillingDate(locale, endDate) }),
      });
      await navigateToBilling();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.billing.error.save') });
    },
  });
  const endDate =
    subscription?.status === 'trial' ? subscription.trialEndsAt : subscription?.periodEnd;
  const excess = preview.data?.excess ?? [];
  const canEnd =
    subscription !== undefined &&
    (subscription.status === 'trial' || subscription.status === 'active') &&
    !subscription.cancelAtPeriodEnd &&
    !subscription.pauseAtPeriodEnd;

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link
          to="/s/$storeId/settings/billing"
          params={{ storeId }}
          className="flex w-fit items-center gap-1 text-label-default text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.change.back')}
        </Link>
        <h1 className="text-heading-h3">
          {t('admin.change.title', { store: store.data?.name ?? '' })}
        </h1>
        {subscription && (
          <p className="text-body-default text-muted-foreground">
            {t('admin.change.current', {
              plan: planName(subscription.planId),
              price: t(
                subscription.period === 'yearly'
                  ? 'admin.billing.price.yearly'
                  : 'admin.billing.price.monthly',
                { price: formatUsd(subscription.priceCents) },
              ),
            })}
          </p>
        )}
      </header>

      <div
        role="group"
        aria-label={t('admin.change.period')}
        className="flex w-fit gap-1 rounded-md bg-muted p-1"
      >
        {(['monthly', 'yearly'] as const).map((option) => (
          <Button
            key={option}
            variant={period === option ? 'outline' : 'ghost'}
            aria-pressed={period === option}
            onClick={() => {
              setChosenPeriod(option);
            }}
          >
            {t(option === 'yearly' ? 'admin.setup.plan.yearly' : 'admin.setup.plan.monthly')}
          </Button>
        ))}
      </div>

      <div
        role="radiogroup"
        aria-label={t('admin.billing.changePlan')}
        className="grid gap-4 md:grid-cols-3"
      >
        {(plans.data ?? []).map((option) => (
          <PlanOption
            key={option.id}
            option={option}
            period={period}
            current={option.id === currentPlan && period === subscription?.period}
            selected={option.id === plan}
            onSelect={() => {
              setChosenPlan(option.id as SubscribablePlan);
            }}
          />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title={t('admin.change.excess.title', { plan: planName(plan) })} />
          <CardContent className="flex flex-col gap-3">
            {unchanged ? (
              <p className="text-body-default text-muted-foreground">{t('admin.change.same')}</p>
            ) : excess.length === 0 ? (
              <p className="text-body-default text-muted-foreground">
                {t('admin.change.noExcess', { plan: planName(plan) })}
              </p>
            ) : (
              excess.map((row) => (
                <Alert
                  key={row.limit}
                  variant="warning"
                  icon={row.limit === 'staffSeats' ? 'users' : 'warehouse'}
                  title={t(
                    row.limit === 'staffSeats'
                      ? 'admin.change.excess.staffSeats'
                      : 'admin.change.excess.locations',
                    { count: row.excess },
                  )}
                >
                  {t('admin.change.excess.body', { plan: planName(plan) })}
                </Alert>
              ))
            )}
          </CardContent>
        </Card>
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader title={t('admin.change.preview.title')} />
            <CardContent>
              {preview.data && !unchanged ? (
                <dl className="flex flex-col gap-2 text-body-default">
                  {preview.data.creditCents > 0 && subscription && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">
                        {t('admin.change.preview.credit', { plan: planName(subscription.planId) })}
                      </dt>
                      <dd>{formatUsd(-preview.data.creditCents)}</dd>
                    </div>
                  )}
                  {preview.data.chargeCents > 0 && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">
                        {t('admin.change.preview.charge', { plan: planName(plan) })}
                      </dt>
                      <dd>{formatUsd(preview.data.chargeCents)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-4 border-t border-border pt-2 text-label-default">
                    <dt>{t('admin.change.preview.dueToday')}</dt>
                    <dd>{formatUsd(preview.data.dueTodayCents)}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">{t('admin.change.preview.then')}</dt>
                    <dd>
                      {t(
                        period === 'yearly'
                          ? 'admin.billing.price.yearly'
                          : 'admin.billing.price.monthly',
                        {
                          price: formatUsd(preview.data.thenCents),
                        },
                      )}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-body-default text-muted-foreground">{t('admin.change.same')}</p>
              )}
            </CardContent>
          </Card>
          <Button
            className="w-fit"
            disabled={unchanged || excess.length > 0 || !preview.data || change.isPending}
            onClick={() => {
              change.mutate();
            }}
          >
            {t('admin.change.submit', { plan: planName(plan) })}
          </Button>
        </div>
      </div>

      {canEnd && (
        <Card>
          <CardHeader
            title={t('admin.change.cancel.title')}
            description={t('admin.change.cancel.body', {
              date: formatBillingDate(locale, endDate),
            })}
          />
          <CardContent className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Checkbox
                checked={pause}
                onCheckedChange={(checked) => {
                  setPause(checked === true);
                }}
                label={t('admin.change.cancel.pause')}
              />
              <p className="ps-6 text-label-small text-muted-foreground">
                {t('admin.change.cancel.pauseHint')}
              </p>
            </div>
            <Button
              variant="outline"
              className="w-fit"
              disabled={end.isPending}
              onClick={() => {
                end.mutate();
              }}
            >
              {pause ? t('admin.change.cancel.pauseSubmit') : t('admin.change.cancel.submit')}
            </Button>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

/**
 * One plan to choose: its name, price for the period, and limits.
 *
 * @param props - The plan, the period, and its state.
 * @param props.option - The plan.
 * @param props.period - The billing period shown.
 * @param props.current - Whether it is the store's plan and period.
 * @param props.selected - Whether it is chosen.
 * @param props.onSelect - Chooses it.
 * @returns The card.
 */
function PlanOption({
  option,
  period,
  current,
  selected,
  onSelect,
}: {
  readonly option: BillingPlanRecord;
  readonly period: BillingPeriod;
  readonly current: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<BillingCatalog>();
  const cents = period === 'yearly' ? option.yearlyCents : option.monthlyCents;
  const seats =
    option.staffSeats === null
      ? t('admin.change.limits.unlimitedSeats')
      : t('admin.change.limits.seats', { count: option.staffSeats });
  const locations =
    option.locations === null
      ? ''
      : ` · ${t('admin.change.limits.locations', { count: option.locations })}`;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex flex-col gap-2 rounded-lg border bg-card p-5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? 'border-2 border-foreground' : 'border-border'}`}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-label-default">
          {t(`admin.setup.plan.name.${option.id as SubscribablePlan}`)}
        </span>
        {selected ? (
          <Badge>{t('admin.change.badge.selected')}</Badge>
        ) : current ? (
          <Badge variant="secondary">{t('admin.change.badge.current')}</Badge>
        ) : null}
      </span>
      <span className="flex items-baseline gap-1">
        <span className="text-heading-h3">{formatMinorAmount(locale, cents, 'USD')}</span>
        <span className="text-label-small text-muted-foreground">
          {period === 'yearly' ? t('admin.change.perYear') : t('admin.change.perMonth')}
        </span>
      </span>
      <span className="text-label-small text-muted-foreground">
        {seats}
        {locations}
      </span>
    </button>
  );
}
