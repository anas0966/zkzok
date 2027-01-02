/**
 * The activity log (Figma 86): who did what, in which store, when and from where, with
 * search, filters, paging and CSV export; and the "Recent activity" card (Figma 07), shown on
 * the home page until the account hub arrives (P1-08).
 * @module admin
 */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  AUDIT_CATEGORIES,
  AUDIT_PERIOD_DAYS,
  readAuditCategory,
  type AuditCategory,
} from '@zkzok/core/audit/catalog';
import { hasAccess, type RoleTemplate } from '@zkzok/core/permissions/catalog';
import { CURRENCY_MINOR_DIGITS, formatMinorAmount } from '@zkzok/core/stores/money';
import {
  formatDate,
  formatList,
  formatNumber,
  formatRegionName,
  type SupportedLocale,
} from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Avatar,
  Button,
  Card,
  CardContent,
  CardHeader,
  EmptyState,
  Icon,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type IconName,
  readInitials,
} from '@zkzok/ui';
import { useState } from 'react';
import { fetchActivityPage, type ActivityEvent, type ActivityFilter } from './activity-api.ts';
import { buildCsv, downloadCsvFile } from './csv.ts';
import { useCurrentAccount } from './current-account.ts';
import { FilterSelect } from './filter-select.tsx';
import { loadActivityCatalog, type ActivityCatalog } from './messages.ts';
import { formatRoleName } from './permission-matrix.tsx';

import { fetchTeamMembers } from './team-api.ts';
import { MY_STORES_QUERY } from './session.ts';

/** The admin translator. */
type Translate = ReturnType<typeof useI18n<ActivityCatalog>>['t'];

/** Events per page of screen 86. */
const ACTIVITY_PAGE_SIZE = 50;

/** At most this many events go into one export. */
const EXPORT_LIMIT = 1000;

/** The label of each period. */
const PERIOD_LABEL_KEYS: Readonly<
  Record<(typeof AUDIT_PERIOD_DAYS)[number], keyof ActivityCatalog>
> = {
  1: 'admin.activity.period.1',
  7: 'admin.activity.period.7',
  30: 'admin.activity.period.30',
  90: 'admin.activity.period.90',
  365: 'admin.activity.period.365',
};

/** The icon of each type (card and table). */
const CATEGORY_ICONS: Readonly<Record<AuditCategory, IconName>> = {
  store: 'store',
  role: 'shield',
  team: 'users',
  security: 'lock',
  product: 'box',
  inventory: 'truck',
  onlineStore: 'globe',
  order: 'cart',
  customer: 'users',
  apps: 'blocks',
  payments: 'card',
  billing: 'receipt',
};

/**
 * Reads a text value from an event's details.
 *
 * @param details - The details.
 * @param key - The value's name.
 * @returns The text, or an empty string.
 */
function readDetailText(details: ActivityEvent['details'], key: string): string {
  const value = details[key];
  return typeof value === 'string' ? value : '';
}

/**
 * Reads a number from an event's details (counts, quantities, transfer numbers).
 *
 * @param details - The details.
 * @param key - The value's name.
 * @returns The number, or 0.
 */
function readDetailNumber(details: ActivityEvent['details'], key: string): number {
  const value = details[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * Names the roles of an invitation or access change: "Accountant in Urban Threads, …".
 *
 * @param t - The admin translator.
 * @param locale - The admin's language (list joining).
 * @param details - The event's details (`stores`).
 * @returns The list, or "no store access".
 */
function describeStoreRoles(
  t: Translate,
  locale: SupportedLocale,
  details: ActivityEvent['details'],
): string {
  const stores = Array.isArray(details['stores'])
    ? (details['stores'] as { storeName?: unknown; roleName?: unknown; roleTemplate?: unknown }[])
    : [];
  if (stores.length === 0) return t('admin.activity.noStores');
  return formatList(
    locale,
    stores.map((store) =>
      t('admin.activity.roleIn', {
        role: formatRoleName(t, {
          template:
            typeof store.roleTemplate === 'string' ? (store.roleTemplate as RoleTemplate) : null,
          name: typeof store.roleName === 'string' ? store.roleName : '',
        }),
        store: typeof store.storeName === 'string' ? store.storeName : '',
      }),
    ),
  );
}

/**
 * Says what an event was, in the admin's language (screen 86 "Action").
 *
 * @param t - The admin translator.
 * @param locale - The admin's language.
 * @param event - The event.
 * @returns The sentence.
 */
function describeAuditEvent(t: Translate, locale: SupportedLocale, event: ActivityEvent): string {
  const { details } = event;
  const role = formatRoleName(t, {
    template:
      typeof details['roleTemplate'] === 'string'
        ? (details['roleTemplate'] as RoleTemplate)
        : null,
    name: readDetailText(details, 'roleName'),
  });
  const plan = readDetailText(details, 'plan');
  const names = Array.isArray(details['names'])
    ? formatList(locale, (details['names'] as unknown[]).map(String))
    : '';
  return t(`admin.activity.action.${event.action}`, {
    names,
    count: readDetailNumber(details, 'count'),
    status: readDetailText(details, 'status'),
    product: readDetailText(details, 'productTitle'),
    file: readDetailText(details, 'fileName'),
    created: readDetailNumber(details, 'created'),
    updated: readDetailNumber(details, 'updated'),
    refused: readDetailNumber(details, 'refused'),
    // The online store's events (P3-06 to P3-10): a theme version, the password turned on or
    // off, a domain, a menu.
    version: readDetailNumber(details, 'version'),
    enabled: details['enabled'] === true ? 'true' : 'false',
    hostname: readDetailText(details, 'hostname'),
    name: readDetailText(details, 'name'),
    delta: formatNumber(locale, readDetailNumber(details, 'delta'), { signDisplay: 'exceptZero' }),
    reason: readDetailText(details, 'reason'),
    onHand: readDetailNumber(details, 'onHand'),
    number: readDetailNumber(details, 'transferNumber'),
    units: readDetailNumber(details, 'units'),
    location: readDetailText(details, 'locationName'),
    store: readDetailText(details, 'storeName'),
    // An order's number (P4-06), as text: "1042", not "1,042".
    order: readDetailText(details, 'orderNumber'),
    customer: readDetailText(details, 'customerName'),
    // A started checkout's number and the cart reminder's delay (P4-10).
    checkout: readDetailText(details, 'checkoutNumber'),
    hours: readDetailNumber(details, 'delayHours'),
    // A store message (P4-09), by its name.
    message: ACTIVITY_MESSAGE_NAMES.includes(readDetailText(details, 'message'))
      ? t(`admin.activity.messageName.${readDetailText(details, 'message') as ActivityMessageName}`)
      : '',
    // A tax region's country (P4-03d), by its name.
    country: readDetailText(details, 'country')
      ? formatRegionName(locale, readDetailText(details, 'country'))
      : '',
    role,
    plan:
      plan === 'basic' || plan === 'pro' || plan === 'advanced'
        ? t(`admin.setup.plan.name.${plan}`)
        : plan,
    email: readDetailText(details, 'email'),
    // A subscription's change (P5-12): its billing period, what ends it, and the card saved.
    period:
      readDetailText(details, 'period') === 'yearly'
        ? t('admin.setup.plan.yearly')
        : t('admin.setup.plan.monthly'),
    choice: readDetailText(details, 'choice'),
    last4: readDetailText(details, 'last4'),
    // An app installed, removed or given new access (P5-02), by its brand name.
    app: readDetailText(details, 'app'),
    // Billing, payments and apps (P5-14): the invoice, an amount, a check's problem.
    invoice: readDetailText(details, 'invoice'),
    amount: formatDetailAmount(locale, details),
    problem: readDetailText(details, 'problem'),
    member: readDetailText(details, 'memberName') || readDetailText(details, 'newOwnerName'),
    roles: describeStoreRoles(t, locale, details),
  });
}

/**
 * Formats an event's amount (`amountCents`, or a dispute's `amount`) in its currency.
 *
 * @param locale - The admin's language.
 * @param details - The details.
 * @returns The amount, or empty without one.
 */
function formatDetailAmount(locale: SupportedLocale, details: ActivityEvent['details']): string {
  const currency = readDetailText(details, 'currency');
  const minor = details['amountCents'] ?? details['amount'];
  if (typeof minor !== 'number' || !Object.hasOwn(CURRENCY_MINOR_DIGITS, currency)) return '';
  return formatMinorAmount(locale, minor, currency as keyof typeof CURRENCY_MINOR_DIGITS);
}

/** The store messages an activity entry may name (P4-09, P4-10). */
const ACTIVITY_MESSAGE_NAMES: readonly string[] = [
  'orderConfirmation',
  'shippingUpdate',
  'orderCancelled',
  'orderRefunded',
  'abandonedCheckout',
] as const;
type ActivityMessageName =
  'orderConfirmation' | 'shippingUpdate' | 'orderCancelled' | 'orderRefunded' | 'abandonedCheckout';

/**
 * Formats when an event happened: "Today 10:41", "Yesterday 09:30", or "Nov 30, 14:05".
 *
 * @param t - The admin translator.
 * @param locale - The admin's language.
 * @param value - An ISO date.
 * @param now - The current time (tests pass a fixed one).
 * @returns The text.
 */
function formatActivityTime(
  t: Translate,
  locale: SupportedLocale,
  value: string,
  now = new Date(),
): string {
  const date = new Date(value);
  const time = formatDate(locale, date, { hour: 'numeric', minute: '2-digit' });
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= startOfToday) return t('admin.activity.today', { time });
  if (date.getTime() >= startOfToday - 86_400_000) return t('admin.activity.yesterday', { time });
  return formatDate(locale, date, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Names the stores an event concerns, or "Account" for an account-wide one.
 *
 * @param t - The admin translator.
 * @param locale - The admin's language.
 * @param event - The event.
 * @param storeNames - Names by store id.
 * @returns The text.
 */
function describeEventStores(
  t: Translate,
  locale: SupportedLocale,
  event: ActivityEvent,
  storeNames: ReadonlyMap<string, string>,
): string {
  if (event.storeIds.length === 0) return t('admin.activity.accountWide');
  return formatList(
    locale,
    event.storeIds.map((id) => storeNames.get(id) ?? readDetailText(event.details, 'storeName')),
  );
}

/**
 * Says where an event came from: "Web · 94.249.x.x".
 *
 * @param t - The admin translator.
 * @param event - The event.
 * @returns The text.
 */
function describeEventSource(t: Translate, event: ActivityEvent): string {
  const source = t(
    event.source === 'system' ? 'admin.activity.source.system' : 'admin.activity.source.web',
  );
  return event.ipMasked ? `${source} · ${event.ipMasked}` : source;
}

/**
 * Reads the person's first account and the stores they see in it.
 *
 * @returns The account (if loaded), its stores' names, and whether they may export.
 */
function useActivityAccount() {
  const stores = useQuery(MY_STORES_QUERY);
  const { account } = useCurrentAccount();
  const settings = account?.permissions.find((row) => row.area === 'settings');
  const storeNames = new Map(
    (stores.data ?? [])
      .filter((store) => store.accountId === account?.id)
      .map((store) => [store.id, store.name]),
  );
  return {
    account,
    storeNames,
    canView: hasAccess(settings, 'view'),
    canExport: hasAccess(settings, 'export'),
  };
}

/**
 * Screen 86: the account's activity log.
 *
 * @returns The page.
 */
function ActivityScreen(): React.JSX.Element {
  const { t, locale } = useI18n<ActivityCatalog>();
  const { account, storeNames, canExport } = useActivityAccount();
  const accountId = account?.id ?? '';
  const [search, setSearch] = useState('');
  const [storeId, setStoreId] = useState('all');
  const [actorUserId, setActorUserId] = useState('all');
  const [category, setCategory] = useState('all');
  const [periodDays, setPeriodDays] = useState(7);
  const members = useQuery({
    queryKey: ['team', accountId, 'members'],
    queryFn: () => fetchTeamMembers(accountId),
    enabled: account !== undefined,
  });
  const filter: ActivityFilter = {
    periodDays,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(storeId === 'all' ? {} : { storeId }),
    ...(actorUserId === 'all' ? {} : { actorUserId }),
    ...(category === 'all' ? {} : { category: category as AuditCategory }),
  };
  const log = useInfiniteQuery({
    queryKey: ['activity', accountId, filter],
    queryFn: ({ pageParam }) => fetchActivityPage(accountId, filter, ACTIVITY_PAGE_SIZE, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: account !== undefined,
  });
  const events = log.data?.pages.flatMap((page) => page.events) ?? [];
  const exportLog = async () => {
    const rows: ActivityEvent[] = [];
    let after: string | null = null;
    do {
      const page = await fetchActivityPage(accountId, filter, 100, after);
      rows.push(...page.events);
      after = page.nextCursor;
    } while (after && rows.length < EXPORT_LIMIT);
    downloadCsvFile(
      'activity.csv',
      buildCsv(
        [
          t('admin.activity.column.when'),
          t('admin.activity.column.who'),
          t('admin.activity.column.store'),
          t('admin.activity.column.action'),
          t('admin.activity.column.from'),
        ],
        rows
          .slice(0, EXPORT_LIMIT)
          .map((event) => [
            event.occurredAt,
            event.actorName,
            describeEventStores(t, locale, event, storeNames),
            describeAuditEvent(t, locale, event),
            describeEventSource(t, event),
          ]),
      ),
    );
  };
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.activity.title')}</h1>
          <p className="text-body-default text-muted-foreground">{t('admin.activity.subtitle')}</p>
        </div>
        {canExport && (
          <Button
            variant="outline"
            icon="dl"
            onClick={() => {
              void exportLog();
            }}
          >
            {t('admin.activity.export')}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          className="w-64"
          placeholder={t('admin.activity.search')}
          aria-label={t('admin.activity.search')}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <FilterSelect
          label={t('admin.activity.filter.store')}
          value={storeId}
          onChange={setStoreId}
          options={[
            ['all', t('admin.activity.filter.allStores')],
            ...[...storeNames].map(([id, name]): [string, string] => [id, name]),
          ]}
        />
        <FilterSelect
          label={t('admin.activity.filter.person')}
          value={actorUserId}
          onChange={setActorUserId}
          options={[
            ['all', t('admin.activity.filter.everyone')],
            ...(members.data ?? []).map((member): [string, string] => [member.userId, member.name]),
          ]}
        />
        <FilterSelect
          label={t('admin.activity.filter.type')}
          value={category}
          onChange={setCategory}
          options={[
            ['all', t('admin.activity.filter.allTypes')],
            ...AUDIT_CATEGORIES.map((type): [string, string] => [
              type,
              t(`admin.activity.type.${type}`),
            ]),
          ]}
        />
        <span className="flex-1" />
        <FilterSelect
          label={t('admin.activity.filter.period')}
          value={String(periodDays)}
          onChange={(next) => {
            setPeriodDays(Number(next));
          }}
          options={AUDIT_PERIOD_DAYS.map((days): [string, string] => [
            String(days),
            t(PERIOD_LABEL_KEYS[days]),
          ])}
        />
      </div>
      {log.error ? (
        <Alert variant="destructive" title={t('admin.activity.error')} role="alert" />
      ) : log.isPending ? (
        <p className="text-muted-foreground">{t('common.loading')}</p>
      ) : events.length === 0 ? (
        <EmptyState
          icon="file"
          title={t('admin.activity.empty.title')}
          description={t('admin.activity.empty.body')}
        />
      ) : (
        <Table label={t('admin.activity.title')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.activity.column.when')}</TableHead>
              <TableHead>{t('admin.activity.column.who')}</TableHead>
              <TableHead>{t('admin.activity.column.store')}</TableHead>
              <TableHead>{t('admin.activity.column.action')}</TableHead>
              <TableHead>{t('admin.activity.column.from')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => {
              const failed = event.action === 'security.signInFailed';
              return (
                <TableRow key={event.id}>
                  <TableCell className="whitespace-nowrap text-body-small">
                    {formatActivityTime(t, locale, event.occurredAt)}
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <Avatar
                        initials={readInitials(event.actorName || t('admin.activity.system'))}
                        size="sm"
                      />
                      {event.actorName || t('admin.activity.system')}
                    </span>
                  </TableCell>
                  <TableCell className="text-body-small">
                    {describeEventStores(t, locale, event, storeNames)}
                  </TableCell>
                  <TableCell className={failed ? 'text-destructive' : undefined}>
                    {describeAuditEvent(t, locale, event)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-body-small text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Icon name={failed ? 'alert' : 'monitor'} size={14} />
                      {t(
                        event.source === 'system'
                          ? 'admin.activity.source.system'
                          : 'admin.activity.source.web',
                      )}
                      {event.ipMasked && (
                        <>
                          {' · '}
                          <span dir="ltr">{event.ipMasked}</span>
                        </>
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {log.hasNextPage && (
        <Button
          variant="outline"
          className="self-center"
          disabled={log.isFetchingNextPage}
          onClick={() => {
            void log.fetchNextPage();
          }}
        >
          {t('admin.activity.loadMore')}
        </Button>
      )}
    </section>
  );
}

/**
 * "Recent activity" (Figma 07): the five latest events with a link to the log. Hidden for
 * people who may not see the log.
 *
 * @returns The card, or nothing.
 */
function RecentActivityList(): React.JSX.Element | null {
  const { t, locale } = useI18n<ActivityCatalog>();
  const { account, storeNames, canView } = useActivityAccount();
  const recent = useQuery({
    queryKey: ['activity', account?.id, 'recent'],
    queryFn: () => fetchActivityPage(account?.id ?? '', {}, 5, null),
    enabled: account !== undefined && canView,
  });
  if (!canView || !recent.data || recent.data.events.length === 0) return null;
  return (
    <Card className="relative">
      <CardHeader title={t('admin.activity.recent')} description={t('admin.activity.recentHint')} />
      <Button variant="ghost" className="absolute end-4 top-4" asChild>
        <Link to="/activity">{t('admin.activity.viewLog')}</Link>
      </Button>
      <CardContent>
        <ul className="flex flex-col gap-4">
          {recent.data.events.map((event) => (
            <li key={event.id} className="flex items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
                <Icon name={CATEGORY_ICONS[readAuditCategory(event.action)]} size={16} />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-body-default">
                  {event.actorName} · {describeAuditEvent(t, locale, event)}
                </span>
                <span className="text-body-small text-muted-foreground">
                  {describeEventStores(t, locale, event, storeNames)}
                </span>
              </div>
              <span className="whitespace-nowrap text-body-small text-muted-foreground">
                {formatActivityTime(t, locale, event.occurredAt)}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/**
 * Screen 86 with the activity log's messages.
 *
 * @returns The page.
 * @see loadActivityCatalog - its messages.
 */
export function ActivityPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadActivityCatalog}>
      <ActivityScreen />
    </I18nScope>
  );
}

/**
 * The recent activity card of the stores page (07), with the log's messages.
 *
 * @returns The card, or nothing for people who may not see the log.
 */
export function RecentActivityCard(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadActivityCatalog}>
      <RecentActivityList />
    </I18nScope>
  );
}
