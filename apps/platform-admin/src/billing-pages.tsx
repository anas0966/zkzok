/**
 * The platform's billing (P5-12): screen 130, the plans with their prices, trial and limits,
 * a draft edited apart from what stores pay and then published (ops and finance; subscribers
 * keep their price for 12 months); and screen 131, the subscriptions' monthly revenue and
 * statuses, the stores whose payment failed, and the dunning schedule.
 * @module platform-admin
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { formatCurrency } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { requestPlatformGraphql } from './platform-api.ts';
import {
  PLATFORM_BILLING_PLANS_QUERY,
  PLATFORM_DUNNING_QUERY,
  PUBLISH_PLAN_MUTATION,
  SAVE_PLAN_DRAFT_MUTATION,
  type PlatformBillingPlan,
  type PlatformBillingSummary,
  type PlatformDunningRow,
  type PlatformListPage,
  type PlatformPlanTerms,
} from './platform-documents.ts';
import type { PlatformCatalog, PlatformMessageKey } from './platform-messages.ts';
import {
  PlatformPageHeader,
  PlatformPager,
  canChangePricing,
  describePlatformError,
  formatPlanName,
  useStaffViewer,
} from './platform-parts.tsx';

/** The query key of the plans. */
const PLANS_KEY = ['platformBillingPlans'];

/** The dunning schedule's steps, as the engine runs them (ADR-0035). */
const DUNNING_STEPS = ['day0', 'day3', 'day7', 'day10', 'day90'] as const;

/** The plan's fields the draft form edits, as text while typed. */
type PlanDraftForm = Record<keyof PlatformPlanTerms, string>;

/**
 * Turns a plan's terms into the form's text: prices in dollars, an empty limit for unlimited.
 *
 * @param terms - The terms.
 * @returns The form's fields.
 */
export function buildPlanDraftForm(terms: PlatformPlanTerms): PlanDraftForm {
  return {
    monthlyCents: String(terms.monthlyCents / 100),
    yearlyCents: String(terms.yearlyCents / 100),
    trialDays: String(terms.trialDays),
    staffSeats: terms.staffSeats === null ? '' : String(terms.staffSeats),
    locations: terms.locations === null ? '' : String(terms.locations),
  };
}

/**
 * Reads the form's text back into terms; the server checks them again.
 *
 * @param form - The fields as typed.
 * @returns The terms, or the first field that is not a number.
 */
export function parsePlanDraftForm(
  form: PlanDraftForm,
): { readonly terms: PlatformPlanTerms } | { readonly invalid: keyof PlatformPlanTerms } {
  const readCents = (text: string) => Math.round(Number(text) * 100);
  const readLimit = (text: string) => (text.trim() === '' ? null : Number(text));
  const terms: PlatformPlanTerms = {
    monthlyCents: readCents(form.monthlyCents),
    yearlyCents: readCents(form.yearlyCents),
    trialDays: Number(form.trialDays),
    staffSeats: readLimit(form.staffSeats),
    locations: readLimit(form.locations),
  };
  const invalid = (Object.keys(terms) as (keyof PlatformPlanTerms)[]).find((key) => {
    const value = terms[key];
    return value !== null && (!Number.isFinite(value) || value < 0 || !Number.isInteger(value));
  });
  return invalid ? { invalid } : { terms };
}

/**
 * The tabs between the plans (130) and the failed payments (131).
 *
 * @returns The tabs.
 */
function BillingTabs(): React.JSX.Element {
  const { t } = useI18n<PlatformCatalog>();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const tabs = [
    { to: '/billing/plans', label: t('platform.billing.tab.plans') },
    { to: '/billing/dunning', label: t('platform.billing.tab.dunning') },
  ] as const;
  return (
    <nav aria-label={t('platform.nav.billing')} className="flex gap-4 border-b border-border">
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          aria-current={path === tab.to ? 'page' : undefined}
          className="-mb-px border-b-2 border-transparent pb-2 text-label-default text-muted-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Screen 130: the plans, and the draft of the one being edited.
 *
 * @returns The screen.
 */
export function PlansPage(): React.JSX.Element {
  const { t, locale } = useI18n<PlatformCatalog>();
  const viewer = useStaffViewer();
  const canEdit = canChangePricing(viewer);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<{ id: string; form: PlanDraftForm } | null>(null);
  const [invalid, setInvalid] = useState<keyof PlatformPlanTerms | null>(null);
  const plans = useQuery({
    queryKey: PLANS_KEY,
    queryFn: async () =>
      (
        await requestPlatformGraphql<{ platformBillingPlans: PlatformBillingPlan[] }>(
          PLATFORM_BILLING_PLANS_QUERY,
        )
      ).platformBillingPlans,
  });
  const showError = (error: unknown) => {
    showToast({ variant: 'error', title: t(describePlatformError(error)) });
  };
  const save = useMutation({
    mutationFn: async (input: { id: string; terms: PlatformPlanTerms }) =>
      (
        await requestPlatformGraphql<{ savePlatformPlanDraft: PlatformBillingPlan[] }>(
          SAVE_PLAN_DRAFT_MUTATION,
          { planId: input.id, terms: input.terms },
        )
      ).savePlatformPlanDraft,
    onSuccess: (updated) => {
      queryClient.setQueryData(PLANS_KEY, updated);
      showToast({ variant: 'success', title: t('platform.plans.saved') });
    },
    onError: showError,
  });
  const publish = useMutation({
    mutationFn: async (planId: string) =>
      (
        await requestPlatformGraphql<{ publishPlatformPlan: PlatformBillingPlan[] }>(
          PUBLISH_PLAN_MUTATION,
          { planId },
        )
      ).publishPlatformPlan,
    onSuccess: (updated) => {
      queryClient.setQueryData(PLANS_KEY, updated);
      setEditing(null);
      showToast({ variant: 'success', title: t('platform.plans.published') });
    },
    onError: showError,
  });
  const formatUsd = (cents: number) => formatCurrency(locale, cents / 100, 'USD');
  const edited = plans.data?.find((plan) => plan.id === editing?.id);
  return (
    <>
      <PlatformPageHeader
        title={t('platform.plans.title')}
        description={t('platform.plans.description')}
      />
      <BillingTabs />
      {!canEdit && <Alert variant="info" title={t('platform.plans.readOnly')} />}
      {plans.isPending ? (
        <Skeleton className="h-40" />
      ) : plans.error ? (
        <Alert variant="destructive" title={t(describePlatformError(plans.error))} />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.data.map((plan) => (
            <li key={plan.id}>
              <Card
                className={editing?.id === plan.id ? 'h-full border-2 border-foreground' : 'h-full'}
              >
                <CardContent className="flex h-full flex-col gap-3 pt-6">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-heading-h5">{formatPlanName(t, plan.id)}</h2>
                    <Badge variant="secondary">
                      {t('platform.plans.subscribers', { count: plan.subscribers })}
                    </Badge>
                  </div>
                  <p className="text-heading-h3" dir="ltr">
                    {formatUsd(plan.monthlyCents)}
                    <span className="ms-1 text-body-small text-muted-foreground">
                      {t('platform.plans.perMonth')} · {formatUsd(plan.yearlyCents)}{' '}
                      {t('platform.plans.perYear')}
                    </span>
                  </p>
                  <ul className="flex flex-col gap-1 text-body-small">
                    <li>
                      {plan.staffSeats === null
                        ? t('platform.plans.unlimitedSeats')
                        : t('platform.plans.seats', { count: plan.staffSeats })}
                    </li>
                    <li>
                      {plan.locations === null
                        ? t('platform.plans.unlimitedLocations')
                        : t('platform.plans.locations', { count: plan.locations })}
                    </li>
                    <li>{t('platform.plans.trial', { count: plan.trialDays })}</li>
                  </ul>
                  {plan.draft && (
                    <Badge variant="warning">{t('platform.plans.draftPending')}</Badge>
                  )}
                  {canEdit && (
                    <Button
                      variant={editing?.id === plan.id ? 'default' : 'outline'}
                      className="mt-auto w-fit"
                      onClick={() => {
                        setInvalid(null);
                        setEditing({ id: plan.id, form: buildPlanDraftForm(plan.draft ?? plan) });
                      }}
                    >
                      {t('platform.plans.edit', { plan: formatPlanName(t, plan.id) })}
                    </Button>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && edited && canEdit && (
        <Card>
          <CardHeader
            title={t('platform.plans.editing', { plan: formatPlanName(t, edited.id) })}
            description={
              edited.draft ? t('platform.plans.draftState') : t('platform.plans.publishedState')
            }
          />
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                const parsed = parsePlanDraftForm(editing.form);
                if ('invalid' in parsed) {
                  setInvalid(parsed.invalid);
                  return;
                }
                setInvalid(null);
                save.mutate({ id: editing.id, terms: parsed.terms });
              }}
            >
              <div className="grid gap-4 md:grid-cols-3">
                {(Object.keys(editing.form) as (keyof PlatformPlanTerms)[]).map((field) => (
                  <FormField
                    key={field}
                    label={t(`platform.plans.field.${field}` as PlatformMessageKey)}
                    {...(invalid === field ? { error: t('platform.plans.invalid') } : {})}
                  >
                    <Input
                      inputMode="decimal"
                      value={editing.form[field]}
                      onChange={(event) => {
                        setEditing({
                          ...editing,
                          form: { ...editing.form, [field]: event.target.value },
                        });
                      }}
                    />
                  </FormField>
                ))}
              </div>
              <p className="text-body-small text-muted-foreground">
                {t('platform.plans.limitHint')}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="outline" disabled={save.isPending}>
                  {t('platform.plans.saveDraft')}
                </Button>
                <Button
                  type="button"
                  disabled={!edited.draft || publish.isPending}
                  onClick={() => {
                    publish.mutate(edited.id);
                  }}
                >
                  {t('platform.plans.publish')}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </>
  );
}

/**
 * Screen 131: the subscriptions' figures, the stores whose payment failed, and the schedule.
 *
 * @returns The screen.
 */
export function DunningPage(): React.JSX.Element {
  const { t, locale, formatDate } = useI18n<PlatformCatalog>();
  const [page, setPage] = useState(1);
  const billing = useQuery({
    queryKey: ['platformDunning', page],
    queryFn: async () =>
      requestPlatformGraphql<{
        platformDunning: PlatformListPage<PlatformDunningRow>;
        platformBillingSummary: PlatformBillingSummary;
      }>(PLATFORM_DUNNING_QUERY, { page }),
    placeholderData: keepPreviousData,
  });
  const formatUsd = (cents: number) => formatCurrency(locale, cents / 100, 'USD');
  const countOf = (status: string) =>
    billing.data?.platformBillingSummary.byStatus.find((row) => row.status === status)
      ?.subscriptions ?? 0;
  const figures = billing.data
    ? [
        {
          label: t('platform.dunning.mrr'),
          value: formatUsd(billing.data.platformBillingSummary.monthlyRecurringCents),
        },
        { label: t('platform.dunning.active'), value: String(countOf('active')) },
        { label: t('platform.dunning.trial'), value: String(countOf('trial')) },
        { label: t('platform.dunning.pastDue'), value: String(countOf('pastDue')) },
        { label: t('platform.dunning.locked'), value: String(countOf('locked')) },
      ]
    : [];
  return (
    <>
      <PlatformPageHeader
        title={t('platform.dunning.title')}
        description={t('platform.dunning.description')}
      />
      <BillingTabs />
      {billing.isPending ? (
        <Skeleton className="h-40" />
      ) : billing.error ? (
        <Alert variant="destructive" title={t(describePlatformError(billing.error))} />
      ) : (
        <>
          <dl className="grid gap-4 sm:grid-cols-3 xl:grid-cols-5">
            {figures.map((figure) => (
              // A definition list allows only one wrapper around each pair, so the card's
              // look is drawn on that wrapper.
              <div
                key={figure.label}
                className="flex flex-col gap-1 rounded-xl border border-border bg-card p-6"
              >
                <dt className="text-body-small text-muted-foreground">{figure.label}</dt>
                <dd className="text-heading-h3" dir="ltr">
                  {figure.value}
                </dd>
              </div>
            ))}
          </dl>
          <Card>
            <CardHeader
              title={t('platform.dunning.failed', { count: billing.data.platformDunning.total })}
            />
            <CardContent className="pt-2">
              {billing.data.platformDunning.rows.length === 0 ? (
                <EmptyState icon="ccheck" title={t('platform.dunning.empty')} />
              ) : (
                <Table label={t('platform.dunning.title')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('platform.dunning.column.store')}</TableHead>
                      <TableHead className="text-end">
                        {t('platform.dunning.column.amount')}
                      </TableHead>
                      <TableHead>{t('platform.dunning.column.reason')}</TableHead>
                      <TableHead>{t('platform.dunning.column.attempts')}</TableHead>
                      <TableHead>{t('platform.dunning.column.since')}</TableHead>
                      <TableHead>{t('platform.dunning.column.status')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {billing.data.platformDunning.rows.map((row) => (
                      <TableRow key={row.storeId}>
                        <TableCell>
                          <div className="flex flex-col">
                            <Link to="/merchants/$accountId" params={{ accountId: row.accountId }}>
                              {row.storeName}
                            </Link>
                            <span className="text-body-small text-muted-foreground" dir="ltr">
                              {row.ownerEmail ?? ''} · {row.invoiceNumber}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-end" dir="ltr">
                          {formatUsd(row.totalCents)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="warning">
                            {t(
                              `platform.dunning.reason.${readDeclineReason(row.declineCode)}` as PlatformMessageKey,
                            )}
                          </Badge>
                        </TableCell>
                        <TableCell>{row.attempts}</TableCell>
                        <TableCell>
                          {row.failedAt
                            ? formatDate(new Date(row.failedAt), { dateStyle: 'medium' })
                            : '—'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={row.status === 'locked' ? 'destructive' : 'warning'}>
                            {t(
                              row.status === 'locked'
                                ? 'platform.dunning.status.locked'
                                : 'platform.dunning.status.pastDue',
                            )}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <PlatformPager
                page={page}
                total={billing.data.platformDunning.total}
                pageSize={25}
                onPageChange={setPage}
              />
            </CardContent>
          </Card>
        </>
      )}
      <Card>
        <CardHeader
          title={t('platform.dunning.schedule')}
          description={t('platform.dunning.scheduleHint')}
        />
        <CardContent>
          <ol className="grid gap-3 md:grid-cols-5">
            {DUNNING_STEPS.map((step) => (
              <li key={step} className="flex flex-col gap-2 rounded-md border border-border p-3">
                <Badge variant="outline">
                  {t(`platform.dunning.step.${step}.day` as PlatformMessageKey)}
                </Badge>
                <span className="text-body-small">
                  {t(`platform.dunning.step.${step}` as PlatformMessageKey)}
                </span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </>
  );
}

/** The refusals the list names; any other is "the bank refused". */
const NAMED_REASONS = [
  'card_declined',
  'insufficient_funds',
  'expired_card',
  'authentication_required',
  'authentication_failed',
] as const;

/**
 * Reads a bank refusal as one of the list's reasons.
 *
 * @param code - The gateway's decline code.
 * @returns The reason's key.
 */
export function readDeclineReason(code: string | null): (typeof NAMED_REASONS)[number] | 'other' {
  return NAMED_REASONS.find((reason) => reason === code) ?? 'other';
}
