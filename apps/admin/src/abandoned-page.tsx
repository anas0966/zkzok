/**
 * The store's abandoned checkouts (Figma 63; P4-10b): the last 30 days' figures against the
 * 30 before (left, recovered with its rate, recovered sales, the best channel), each started
 * checkout with its contact, cart and recovery, "Send" for one not reminded yet, "View" for
 * its details, and the recovery settings (on or off, the delay). The reminder's channels and
 * text live in Notifications (47).
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatNumber, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  EmptyState,
  Icon,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  readInitials,
  useToast,
  type IconName,
} from '@zkzok/ui';
import { useState } from 'react';
import {
  CART_REMINDER_DELAY_CHOICES,
  buildAbandonedQueryKey,
  formatCheckoutNumber,
  readAbandonedSearch,
  requestCartRecoverySummary,
  requestStoreCartCheckouts,
  requestStoreCartRecovery,
  submitCartReminder,
  submitStoreCartRecovery,
  type CartRecoverySummaryRecord,
  type StoreCartCheckoutRecord,
  type StoreCartRecoveryRecord,
} from './abandoned-api.ts';
import { buildProductQueryKey, LoadErrorAlert } from './catalog-shared.tsx';
import { FilterSelect } from './filter-select.tsx';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import { ListPageNav, formatOrderMoney, formatOrderTime } from './orders-page.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';

/** Each channel's icon. */
const CHANNEL_ICONS: Readonly<Record<'email' | 'whatsapp', IconName>> = {
  email: 'mail',
  whatsapp: 'msg',
};

/** Each recovery's badge tone. */
const RECOVERY_TONES = {
  notSent: 'outline',
  sent: 'info',
  opened: 'warning',
  recovered: 'success',
} as const;

/**
 * Screen 63 with the orders' messages.
 *
 * @returns The page.
 */
export function AbandonedCheckoutsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <AbandonedScreen />
    </I18nScope>
  );
}

/**
 * The abandoned checkouts screen (63).
 *
 * @returns The page.
 */
function AbandonedScreen(): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const search = readAbandonedSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const page = search.page ?? 1;
  const [viewing, setViewing] = useState<StoreCartCheckoutRecord | null>(null);
  const [editingSettings, setEditingSettings] = useState(false);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const list = useQuery({
    queryKey: buildAbandonedQueryKey(storeId, 'list', page),
    queryFn: () => requestStoreCartCheckouts(storeId, page),
  });
  const summary = useQuery({
    queryKey: buildAbandonedQueryKey(storeId, 'summary'),
    queryFn: () => requestCartRecoverySummary(storeId),
  });
  const send = useMutation({
    mutationFn: (checkoutId: string) => submitCartReminder(storeId, checkoutId),
    onSuccess: () => {
      showToast({ variant: 'success', title: t('abandoned.toast.sent') });
      void queryClient.invalidateQueries({ queryKey: ['abandoned', storeId] });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('abandoned.error.send') });
    },
  });
  const findArea = (area: string) => store.data?.permissions.find((row) => row.area === area);
  const canSend = hasAccess(findArea('orders'), 'edit');
  const canEditSettings = hasAccess(findArea('settings'), 'edit');
  const none = list.data?.items.length === 0 && page === 1;
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('abandoned.title')}</h1>
          <p className="text-body-small text-muted-foreground">{t('abandoned.subtitle')}</p>
        </div>
        {canEditSettings && (
          <Button
            variant="outline"
            onClick={() => {
              setEditingSettings(true);
            }}
          >
            <Icon name="settings" />
            {t('abandoned.settings')}
          </Button>
        )}
      </header>
      {summary.data && <RecoveryCards summary={summary.data} />}
      {list.error ? (
        <LoadErrorAlert title={t('abandoned.error.load')} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton className="h-40 w-full" />
      ) : none ? (
        <EmptyState
          icon="cart"
          title={t('abandoned.empty')}
          description={t('abandoned.emptyBody')}
        />
      ) : (
        <>
          <CheckoutsTable
            items={list.data.items}
            canSend={canSend}
            sending={send.isPending ? send.variables : null}
            onSend={(checkoutId) => {
              send.mutate(checkoutId);
            }}
            onView={setViewing}
          />
          <ListPageNav
            label={t('abandoned.pagination.label')}
            page={list.data.page}
            pages={list.data.pageCount}
            onPage={(next) => {
              void navigate({
                to: '/s/$storeId/orders/abandoned',
                params: { storeId },
                search: readAbandonedSearch({ page: next }),
                replace: true,
              });
            }}
          />
        </>
      )}
      {viewing && (
        <CheckoutDetailsDialog
          checkout={viewing}
          storeId={storeId}
          onClose={() => {
            setViewing(null);
          }}
        />
      )}
      {editingSettings && (
        <RecoverySettingsDialog
          storeId={storeId}
          onClose={() => {
            setEditingSettings(false);
          }}
        />
      )}
    </section>
  );
}

/**
 * Formats a share as a whole percentage.
 *
 * @param locale - The admin's language.
 * @param part - The part.
 * @param whole - The whole.
 * @returns E.g. `18%`, or `0%` for an empty whole.
 */
function formatShare(locale: SupportedLocale, part: number, whole: number): string {
  return formatNumber(locale, whole === 0 ? 0 : part / whole, {
    style: 'percent',
    maximumFractionDigits: 0,
  });
}

/**
 * One of the screen's figure cards: its label and icon, the figure, and a note or a change.
 *
 * @param props - The card's texts.
 * @param props.label - What it counts.
 * @param props.icon - Its icon.
 * @param props.value - The figure.
 * @param props.note - The line under it, if any.
 * @param props.change - The change from the 30 days before, if any.
 * @param props.changeLabel - What the change means, for assistive technology.
 * @returns The card.
 */
function RecoveryCard({
  label,
  icon,
  value,
  note,
  change,
  changeLabel,
}: {
  readonly label: string;
  readonly icon: IconName;
  readonly value: string;
  readonly note?: string;
  readonly change?: string;
  readonly changeLabel?: string;
}): React.JSX.Element {
  return (
    <Card className="grid gap-2 p-4">
      <div className="flex items-center justify-between gap-2 text-body-small text-muted-foreground">
        <span>{label}</span>
        <Icon name={icon} aria-hidden="true" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-heading-h4">{value}</span>
        {change && (
          <Badge variant="success" title={changeLabel} aria-label={changeLabel}>
            {change}
          </Badge>
        )}
      </div>
      {note && <span className="text-body-small text-muted-foreground">{note}</span>}
    </Card>
  );
}

/**
 * The four figure cards (63): left, recovered with its rate, recovered sales, best channel;
 * the recovered count and sales show their change from the 30 days before, when those had any.
 *
 * @param props - The figures.
 * @param props.summary - The 30 days and the 30 before.
 * @returns The cards.
 */
function RecoveryCards({
  summary,
}: {
  readonly summary: CartRecoverySummaryRecord;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const { current, previous, currency } = summary;
  const compared = previous.abandoned > 0;
  const recoveredChange =
    compared && previous.recovered > 0
      ? formatNumber(locale, (current.recovered - previous.recovered) / previous.recovered, {
          style: 'percent',
          maximumFractionDigits: 0,
          signDisplay: 'exceptZero',
        })
      : undefined;
  const salesDelta = current.recoveredSales - previous.recoveredSales;
  const salesChange = compared
    ? `${salesDelta > 0 ? '+' : salesDelta < 0 ? '−' : ''}${formatOrderMoney(locale, Math.abs(salesDelta), currency)}`
    : undefined;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <RecoveryCard
        label={t('abandoned.card.abandoned')}
        icon="cart"
        value={formatNumber(locale, current.abandoned)}
        note={t('abandoned.card.abandonedNote')}
      />
      <RecoveryCard
        label={t('abandoned.card.recovered')}
        icon="refresh"
        value={formatNumber(locale, current.recovered)}
        note={t('abandoned.card.rate', {
          rate: formatShare(locale, current.recovered, current.abandoned),
        })}
        {...(recoveredChange
          ? {
              change: recoveredChange,
              changeLabel: t('abandoned.card.change', { change: recoveredChange }),
            }
          : {})}
      />
      <RecoveryCard
        label={t('abandoned.card.sales')}
        icon="dollar"
        value={formatOrderMoney(locale, current.recoveredSales, currency)}
        {...(salesChange
          ? {
              change: salesChange,
              changeLabel: t('abandoned.card.change', { change: salesChange }),
            }
          : {})}
      />
      <RecoveryCard
        label={t('abandoned.card.channel')}
        icon={summary.bestChannel ? CHANNEL_ICONS[summary.bestChannel] : 'msg'}
        value={
          summary.bestChannel
            ? t(`abandoned.channel.${summary.bestChannel}`)
            : t('abandoned.card.noChannel')
        }
        {...(summary.bestChannel
          ? {
              note: t('abandoned.card.channelNote', {
                count: formatNumber(locale, summary.bestChannelRecovered),
              }),
            }
          : {})}
      />
    </div>
  );
}

/**
 * Names a checkout's shopper: their name, else their email or phone, else "No name".
 *
 * @param t - The translator.
 * @param checkout - The checkout.
 * @returns The name.
 */
function describeCheckoutShopper(
  t: ReturnType<typeof useI18n<OrdersCatalog>>['t'],
  checkout: StoreCartCheckoutRecord,
): string {
  const name = `${checkout.firstName} ${checkout.lastName}`.trim();
  return name === '' ? (checkout.email ?? checkout.phone ?? t('abandoned.noName')) : name;
}

/**
 * A checkout's recovery badge: not sent, sent, opened, or recovered with its order.
 *
 * @param props - The checkout.
 * @param props.checkout - Its recovery and order.
 * @returns The badge.
 */
function RecoveryBadge({
  checkout,
}: {
  readonly checkout: StoreCartCheckoutRecord;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  return (
    <Badge variant={RECOVERY_TONES[checkout.recovery]}>
      {checkout.recovery === 'recovered'
        ? t('abandoned.recovery.recovered', { number: String(checkout.orderNumber ?? '') })
        : t(`abandoned.recovery.${checkout.recovery}`)}
    </Badge>
  );
}

/**
 * The started checkouts as a table (63).
 *
 * @param props - The rows and what the member may do.
 * @param props.items - The checkouts.
 * @param props.canSend - Whether the member may send reminders (orders: edit).
 * @param props.sending - The checkout being sent, if any.
 * @param props.onSend - Sends one's reminder.
 * @param props.onView - Opens one's details.
 * @returns The table.
 */
function CheckoutsTable({
  items,
  canSend,
  sending,
  onSend,
  onView,
}: {
  readonly items: readonly StoreCartCheckoutRecord[];
  readonly canSend: boolean;
  readonly sending: string | null | undefined;
  readonly onSend: (checkoutId: string) => void;
  readonly onView: (checkout: StoreCartCheckoutRecord) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <div className="max-w-full overflow-x-auto rounded-md border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('abandoned.column.checkout')}</TableHead>
            <TableHead>{t('abandoned.column.date')}</TableHead>
            <TableHead>{t('abandoned.column.customer')}</TableHead>
            <TableHead>{t('abandoned.column.contact')}</TableHead>
            <TableHead className="text-end">{t('abandoned.column.cart')}</TableHead>
            <TableHead>{t('abandoned.column.recovery')}</TableHead>
            <TableHead>
              <span className="sr-only">{t('abandoned.column.actions')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((checkout) => {
            const number = formatCheckoutNumber(checkout.number);
            const shopper = describeCheckoutShopper(t, checkout);
            return (
              <TableRow key={checkout.id}>
                <TableCell className="text-label-default whitespace-nowrap">{number}</TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatOrderTime(locale, checkout.createdAt)}
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <Avatar size="sm" initials={readInitials(shopper)} />
                    {shopper}
                  </span>
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <Icon name={CHANNEL_ICONS[checkout.channel]} aria-hidden="true" />
                    {t(`abandoned.channel.${checkout.channel}`)}
                  </span>
                </TableCell>
                <TableCell className="text-end whitespace-nowrap">
                  {formatOrderMoney(locale, checkout.subtotal, checkout.currency)}
                </TableCell>
                <TableCell>
                  <RecoveryBadge checkout={checkout} />
                </TableCell>
                <TableCell className="text-end">
                  {canSend && checkout.canSend ? (
                    <Button
                      variant="outline"
                      disabled={sending === checkout.id}
                      aria-label={t('abandoned.sendLabel', { checkout: number })}
                      onClick={() => {
                        onSend(checkout.id);
                      }}
                    >
                      <Icon name="send" />
                      {t('abandoned.send')}
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      aria-label={t('abandoned.viewLabel', { checkout: number })}
                      onClick={() => {
                        onView(checkout);
                      }}
                    >
                      {t('abandoned.view')}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * A checkout's details: when it started, its contact (hidden from a role that hides
 * customers' contact), its cart, its reminder, and the order it became.
 *
 * @param props - The checkout and how to close.
 * @param props.checkout - The checkout.
 * @param props.storeId - The store, for the order's link.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function CheckoutDetailsDialog({
  checkout,
  storeId,
  onClose,
}: {
  readonly checkout: StoreCartCheckoutRecord;
  readonly storeId: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const hidden = checkout.email === null && checkout.phone === null;
  const rows: [string, React.ReactNode][] = [
    [t('abandoned.details.started'), formatOrderTime(locale, checkout.createdAt)],
    [t('abandoned.column.customer'), describeCheckoutShopper(t, checkout)],
    ...(hidden
      ? ([[t('abandoned.column.contact'), t('abandoned.hidden')]] as [string, string][])
      : ([
          ...(checkout.email ? [[t('abandoned.details.email'), checkout.email]] : []),
          ...(checkout.phone
            ? [[t('abandoned.details.phone'), <bdi key="phone">{checkout.phone}</bdi>]]
            : []),
        ] as [string, React.ReactNode][])),
    [t('abandoned.details.items'), formatNumber(locale, checkout.itemCount)],
    [t('abandoned.column.cart'), formatOrderMoney(locale, checkout.subtotal, checkout.currency)],
    [
      t('abandoned.details.reminder'),
      checkout.reminderSentAt
        ? t('abandoned.details.reminderSent', {
            time: formatOrderTime(locale, checkout.reminderSentAt),
            channel: t(`abandoned.channel.${checkout.channel}`),
          })
        : t('abandoned.recovery.notSent'),
    ],
  ];
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('abandoned.details.title', { checkout: formatCheckoutNumber(checkout.number) })}
        closeLabel={t('common.close')}
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body-default">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4">
          <RecoveryBadge checkout={checkout} />
        </div>
        {checkout.orderId && checkout.orderNumber !== null && (
          <Button asChild variant="outline" className="mt-4">
            <Link to="/s/$storeId/orders/$orderId" params={{ storeId, orderId: checkout.orderId }}>
              {t('abandoned.details.openOrder', { number: String(checkout.orderNumber) })}
            </Link>
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The recovery settings (63's "Recovery settings"): on or off and the delay; the reminder's
 * channels and text are edited in Notifications (47).
 *
 * @param props - The store and how to close.
 * @param props.storeId - The store.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function RecoverySettingsDialog({
  storeId,
  onClose,
}: {
  readonly storeId: string;
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const settingsKey = buildAbandonedQueryKey(storeId, 'settings');
  const current = useQuery({
    queryKey: settingsKey,
    queryFn: () => requestStoreCartRecovery(storeId),
  });
  const [draft, setDraft] = useState<StoreCartRecoveryRecord | null>(null);
  const shown = draft ?? current.data ?? null;
  const save = useMutation({
    mutationFn: (settings: StoreCartRecoveryRecord) => submitStoreCartRecovery(storeId, settings),
    onSuccess: (saved) => {
      queryClient.setQueryData(settingsKey, saved);
      showToast({ variant: 'success', title: t('abandoned.toast.saved') });
      onClose();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('abandoned.error.save') });
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('abandoned.dialog.title')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('abandoned.dialog.cancel')}
            </Button>
            <Button
              type="button"
              disabled={!shown || save.isPending}
              onClick={() => {
                if (shown) save.mutate(shown);
              }}
            >
              {t('abandoned.dialog.save')}
            </Button>
          </>
        }
      >
        {!shown ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="grid gap-5">
            <label className="flex items-start justify-between gap-4">
              <span className="grid gap-1">
                <span className="text-label-default">{t('abandoned.dialog.enabled')}</span>
                <span className="text-body-small text-muted-foreground">
                  {t('abandoned.dialog.enabledHint')}
                </span>
              </span>
              <Switch
                checked={shown.enabled}
                aria-label={t('abandoned.dialog.enabled')}
                onCheckedChange={(enabled) => {
                  setDraft({ ...shown, enabled });
                }}
              />
            </label>
            <div className="grid gap-2">
              <span className="text-label-default">{t('abandoned.dialog.delay')}</span>
              <FilterSelect
                label={t('abandoned.dialog.delay')}
                value={String(shown.delayHours)}
                onChange={(value) => {
                  setDraft({ ...shown, delayHours: Number(value) });
                }}
                options={CART_REMINDER_DELAY_CHOICES.map((hours) => [
                  String(hours),
                  t('abandoned.dialog.delayHours', { hours }),
                ])}
              />
            </div>
            <Link
              to="/s/$storeId/settings/notifications"
              params={{ storeId }}
              className="text-body-small underline underline-offset-4"
            >
              {t('abandoned.dialog.messages')}
            </Link>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
