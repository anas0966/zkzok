/**
 * Subscriptions (Figma 08): the monthly total, the next charge, active stores, and each
 * store's plan, status, renewal and amount, shown monthly or yearly. Each store leads to its
 * Plan & billing page (39, P5-12), where its card, invoices and plan change.
 * @module admin
 */
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { calculateNextRenewal } from '@zkzok/core/stores/catalog';
import { formatDate, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Icon,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type IconName,
} from '@zkzok/ui';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  StoreStatusBadge,
  ViewToggle,
  calculateStoreMonthlyUsd,
  UsdAmount,
  useAccountStores,
} from './hub-parts.tsx';
import type { AdminCatalog } from './messages.ts';
import type { SetupStore } from './setup-api.ts';

/** A long date: "Dec 12, 2026". */
const LONG_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * One summary card of screen 08.
 *
 * @param props - Title, icon, the figure, and the line under it.
 * @returns The card.
 */
function SummaryCard({
  title,
  icon,
  value,
  hint,
}: {
  readonly title: string;
  readonly icon: IconName;
  readonly value: React.ReactNode;
  readonly hint: React.ReactNode;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-6">
        <span className="flex items-center justify-between text-body-small text-muted-foreground">
          {title}
          <Icon name={icon} size={16} />
        </span>
        <span className="text-heading-h3">{value}</span>
        <span className="text-body-small text-muted-foreground">{hint}</span>
      </CardContent>
    </Card>
  );
}

/**
 * Formats a renewal date, or a dash without one.
 *
 * @param locale - The admin's language.
 * @param date - The date.
 * @returns The text.
 */
function formatRenewal(locale: SupportedLocale, date: Date | null): string {
  return date ? formatDate(locale, date, LONG_DATE) : '—';
}

/**
 * Screen 08: the account's subscriptions. Needs "payouts & billing: view" on the account.
 *
 * @returns The page.
 */
export function SubscriptionsPage(): React.JSX.Element {
  const { t, locale } = useI18n<AdminCatalog>();
  const { account, stores, isPending } = useAccountStores();
  const [period, setPeriod] = useState<'monthly' | 'yearly'>('monthly');
  if (isPending) return <p className="text-muted-foreground">{t('common.loading')}</p>;
  const payouts = account?.permissions.find((row) => row.area === 'payouts');
  if (!hasAccess(payouts, 'view')) {
    return <Alert variant="destructive" title={t('admin.subscriptions.forbidden')} role="alert" />;
  }
  const live = stores.filter((store) => store.status !== 'archived');
  const planned = live.filter((store) => store.plan !== null);
  const renewals = planned
    .map((store) => ({
      store,
      date: calculateNextRenewal(store.trialEndsAt, store.billingInterval),
    }))
    .filter((entry): entry is { store: SetupStore; date: Date } => entry.date !== null)
    .sort((a, b) => a.date.getTime() - b.date.getTime());
  const next = renewals[0];
  const monthlyTotal = live.reduce((sum, store) => sum + calculateStoreMonthlyUsd(store), 0);
  const active = live.filter((store) => store.status === 'active' || store.status === 'trial');
  const inTrial = live.filter((store) => store.status === 'trial');
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('admin.subscriptions.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('admin.subscriptions.subtitle')}
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <SummaryCard
          title={t('admin.subscriptions.monthlyTotal')}
          icon="dollar"
          value={<UsdAmount amount={monthlyTotal} />}
          hint={t('admin.subscriptions.monthlyHint')}
        />
        <SummaryCard
          title={t('admin.subscriptions.nextCharge')}
          icon="cal"
          value={next ? formatDate(locale, next.date, { day: 'numeric', month: 'short' }) : '—'}
          hint={
            next ? (
              <>
                {next.store.name} ·{' '}
                <UsdAmount
                  amount={
                    calculateStoreMonthlyUsd(next.store) *
                    (next.store.billingInterval === 'yearly' ? 12 : 1)
                  }
                />
              </>
            ) : (
              ''
            )
          }
        />
        <SummaryCard
          title={t('admin.subscriptions.activeStores')}
          icon="store"
          value={t('admin.subscriptions.activeCount', {
            active: active.length,
            total: live.length,
          })}
          hint={t('admin.subscriptions.trialCount', { count: inTrial.length })}
        />
      </div>
      <Card>
        <div className="flex items-center justify-between gap-4 pe-6">
          <CardHeader title={t('admin.subscriptions.plans')} />
          <ViewToggle
            label={t('admin.subscriptions.period')}
            value={period}
            onChange={setPeriod}
            options={[
              ['monthly', t('admin.subscriptions.period.monthly')],
              ['yearly', t('admin.subscriptions.period.yearly')],
            ]}
          />
        </div>
        <CardContent>
          {planned.length === 0 ? (
            <EmptyState icon="receipt" title={t('admin.subscriptions.empty')} />
          ) : (
            <Table label={t('admin.subscriptions.title')}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('admin.stores.column.store')}</TableHead>
                  <TableHead>{t('admin.stores.column.plan')}</TableHead>
                  <TableHead>{t('admin.stores.column.status')}</TableHead>
                  <TableHead>{t('admin.subscriptions.column.renews')}</TableHead>
                  <TableHead className="text-end">
                    {t('admin.subscriptions.column.amount')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {planned.map((store) => (
                  <TableRow key={store.id}>
                    <TableCell>
                      <div className="flex flex-col">
                        {/* Its plan, card and invoices are on its Plan & billing page (39). */}
                        <Link
                          to="/s/$storeId/settings/billing"
                          params={{ storeId: store.id }}
                          className="w-fit underline-offset-4 hover:underline"
                        >
                          {store.name}
                        </Link>
                        <span className="text-body-small text-muted-foreground" dir="ltr">
                          {store.address}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {store.plan ? t(`admin.setup.plan.name.${store.plan}`) : ''}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <StoreStatusBadge store={store} />
                    </TableCell>
                    <TableCell>
                      {formatRenewal(
                        locale,
                        calculateNextRenewal(store.trialEndsAt, store.billingInterval),
                      )}
                    </TableCell>
                    <TableCell className="text-end">
                      <UsdAmount
                        amount={calculateStoreMonthlyUsd(store) * (period === 'yearly' ? 12 : 1)}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <p className="flex items-center gap-2 text-body-small text-muted-foreground">
        <Icon name="info" size={14} />
        {t('admin.subscriptions.note')}
      </p>
    </section>
  );
}
