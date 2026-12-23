/**
 * An order in the admin (Figma 17, 216 on a phone; P4-06b): its number, status and when it
 * was placed; what was sold; the amounts; the customer, their contact and address; the
 * timeline with the team's notes; and what a member with "orders: edit" does: confirm a
 * cash-on-delivery order by hand, mark a transfer received, cancel with a reason. Fulfilment,
 * refunds, editing and printing come later (P4-07). One column on a phone.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  FormField,
  Icon,
  Textarea,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import {
  buildOrderListQueryKey,
  buildStoreOrderQueryKey,
  requestStoreOrder,
  submitOrderCancellation,
  submitOrderConfirmation,
  submitOrderNote,
  submitOrderPayment,
  type StoreOrderRecord,
} from './orders-api.ts';
import { OrderBadges, formatOrderMoney, formatOrderTime } from './orders-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';

/** The statuses an order may be cancelled from (fulfilled ones are returned, P4-07). */
const CANCELLABLE = new Set(['unconfirmed', 'awaiting_payment', 'confirmed']);

/** The longest cancellation reason and team note (as the API). */
const MAX_REASON = 500;
const MAX_NOTE = 2000;

/** The action waiting for its dialog. */
type PendingAction = 'cancel' | 'confirm' | null;

/**
 * Reads the order's id from the address.
 *
 * @param params - The route's parameters.
 * @returns The order's id, or `''`.
 */
function readOrderIdParam(params: unknown): string {
  const value = (params as { orderId?: unknown } | null)?.orderId;
  return typeof value === 'string' ? value : '';
}

/**
 * Screen 17 with the orders' messages.
 *
 * @returns The page.
 */
export function OrderPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <OrderScreen />
    </I18nScope>
  );
}

/**
 * The amounts card (17's "Payment").
 *
 * @param props - The order.
 * @param props.order - Its amounts, way to pay and rate.
 * @returns The card.
 */
function OrderPaymentCard({ order }: { readonly order: StoreOrderRecord }): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const formatAmount = (amount: number) => formatOrderMoney(locale, amount, order.currency);
  const { totals } = order;
  const rows: [string, string][] = [
    [t('orders.detail.subtotal'), formatAmount(totals.subtotal)],
    [
      t('orders.detail.shipping', { rate: order.shippingRate.name }),
      totals.shipping === 0 ? t('orders.detail.free') : formatAmount(totals.shipping),
    ],
    ...(totals.codFee > 0
      ? [[t('orders.detail.codFee'), formatAmount(totals.codFee)] as [string, string]]
      : []),
    ...(totals.tax > 0
      ? [
          [
            totals.taxIncluded ? t('orders.detail.taxIncluded') : t('orders.detail.tax'),
            formatAmount(totals.tax),
          ] as [string, string],
        ]
      : []),
  ];
  return (
    <Card>
      <CardHeader
        title={t('orders.detail.payment')}
        description={t(`orders.method.${order.paymentMethod}`)}
      />
      <CardContent>
        <dl className="grid gap-2 text-body-default">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-4 border-t border-border pt-2 text-label-large">
            <dt>{t('orders.detail.total')}</dt>
            <dd className="tabular-nums">{formatAmount(totals.total)}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

/**
 * The customer card: contact, consent, the address and their note.
 *
 * @param props - The order.
 * @param props.order - Its contact and address.
 * @returns The card.
 */
function OrderCustomerCard({ order }: { readonly order: StoreOrderRecord }): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const address = order.shippingAddress;
  const place = [
    address.city,
    address.region ? (readRegionName(address.region, locale) ?? address.region) : null,
    address.postalCode,
  ]
    .filter(Boolean)
    .join(locale === 'ar' ? '، ' : ', ');
  return (
    <Card>
      <CardHeader title={t('orders.detail.customer')} />
      <CardContent className="grid gap-4 text-body-default">
        <div className="grid gap-1">
          <p className="text-label-default">
            {address.firstName} {address.lastName}
          </p>
          <p className="text-body-small text-muted-foreground">{t('orders.detail.contact')}</p>
          {order.email && (
            <p className="flex items-center gap-2 break-all">
              <Icon name="mail" size={16} />
              {order.email}
            </p>
          )}
          <p className="flex items-center gap-2">
            <Icon name="phone" size={16} />
            <span dir="ltr">{order.phone}</span>
          </p>
          {order.marketingConsent && (
            <p className="text-body-small text-muted-foreground">{t('orders.detail.marketing')}</p>
          )}
        </div>
        <div className="grid gap-1 border-t border-border pt-3">
          <p className="text-body-small text-muted-foreground">{t('orders.detail.address')}</p>
          <address className="not-italic">
            {address.firstName} {address.lastName}
            <br />
            {address.company && (
              <>
                {address.company}
                <br />
              </>
            )}
            {address.address1}
            <br />
            {address.address2 && (
              <>
                {address.address2}
                <br />
              </>
            )}
            {place}
            <br />
            {formatRegionName(locale, address.country)}
          </address>
        </div>
        {order.note && (
          <div className="grid gap-1 border-t border-border pt-3">
            <p className="text-body-small text-muted-foreground">
              {t('orders.detail.shopperNote')}
            </p>
            <p className="whitespace-pre-wrap">{order.note}</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The timeline (17): newest first, with the team's notes and a box to add one.
 *
 * @param props - The order, whether a note may be written, and how to write it.
 * @param props.order - The order's events.
 * @param props.canEdit - Whether the member may write notes.
 * @param props.pending - Whether a note is being saved.
 * @param props.onNote - Saves a note; resolves whether it was saved.
 * @returns The card.
 */
function OrderTimelineCard({
  order,
  canEdit,
  pending,
  onNote,
}: {
  readonly order: StoreOrderRecord;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly onNote: (note: string) => Promise<boolean>;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const [note, setNote] = useState('');
  return (
    <Card>
      <CardHeader title={t('orders.timeline.title')} />
      <CardContent className="grid gap-4">
        {canEdit && (
          <form
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
            onSubmit={(event) => {
              event.preventDefault();
              void onNote(note).then((saved) => {
                if (saved) setNote('');
              });
            }}
          >
            <Textarea
              aria-label={t('orders.timeline.noteLabel')}
              placeholder={t('orders.timeline.notePlaceholder')}
              rows={2}
              maxLength={MAX_NOTE}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
              }}
              className="flex-1"
            />
            <Button type="submit" variant="outline" disabled={pending || note.trim() === ''}>
              {t('orders.timeline.post')}
            </Button>
          </form>
        )}
        <ol className="grid gap-3">
          {[...order.events].reverse().map((event) => {
            const actor =
              event.actorType === 'member'
                ? (event.actorName ?? '')
                : t(`orders.timeline.${event.actorType === 'shopper' ? 'shopper' : 'system'}`);
            const text =
              event.kind === 'cancelled' && event.actorType === 'system'
                ? t('orders.event.cancelledAutomatically')
                : t(`orders.event.${event.kind}`, { actor });
            return (
              <li key={event.id} className="flex justify-between gap-4 text-body-default">
                <div className="grid gap-1">
                  <p className={event.kind === 'note' ? 'text-label-default' : undefined}>{text}</p>
                  {event.note && (
                    <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-body-small">
                      {event.note}
                    </p>
                  )}
                </div>
                <time
                  dateTime={event.createdAt}
                  className="shrink-0 text-body-small whitespace-nowrap text-muted-foreground"
                >
                  {formatOrderTime(locale, event.createdAt)}
                </time>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

/**
 * The order page (17, 216).
 *
 * @returns The page.
 */
function OrderScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const orderId = readOrderIdParam(params);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);
  const [reason, setReason] = useState('');
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildStoreOrderQueryKey(storeId, orderId);
  const order = useQuery({
    queryKey: key,
    queryFn: () => requestStoreOrder(storeId, orderId),
    // An order that is not the store's stays missing: no retries.
    retry: (count, error) =>
      !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3,
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'orders'),
    'edit',
  );
  const change = useMutation({
    mutationFn: async (work: {
      readonly run: () => Promise<StoreOrderRecord>;
      readonly done: string;
    }) => {
      const changed = await work.run();
      return { changed, done: work.done };
    },
    onSuccess: async ({ changed, done }) => {
      queryClient.setQueryData(key, changed);
      setPendingAction(null);
      setReason('');
      showToast({ variant: 'success', title: done });
      await queryClient.invalidateQueries({ queryKey: buildOrderListQueryKey(storeId) });
    },
    onError: async (error) => {
      setPendingAction(null);
      // Changed in the meantime (paid, cancelled by the worker…): show it as it now is.
      if (error instanceof GraphqlRequestError && error.code === 'INVALID_STATE') {
        showToast({ variant: 'info', title: t('orders.toast.stale') });
        await queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      showToast({ variant: 'error', title: t('orders.toast.failed') });
    },
  });

  if (!order.data) {
    const missing = order.error instanceof GraphqlRequestError && order.error.code === 'NOT_FOUND';
    return (
      <section className="p-4 md:p-6">
        <EditorLoadState
          missing={missing}
          failed={Boolean(order.error) && !missing}
          errorTitle={t('orders.detail.error')}
          cards={3}
        />
      </section>
    );
  }
  const current = order.data;
  const number = String(current.number);
  const itemCount = current.lines.reduce((sum, line) => sum + line.quantity, 0);
  const actions = canEdit
    ? [
        ...(current.status === 'unconfirmed'
          ? [
              {
                id: 'confirm',
                label: t('orders.action.confirm'),
                primary: true,
                run: () => {
                  setPendingAction('confirm');
                },
              },
            ]
          : []),
        ...(current.status === 'awaiting_payment'
          ? [
              {
                id: 'paid',
                label: t('orders.action.markPaid'),
                primary: true,
                run: () => {
                  change.mutate({
                    run: () => submitOrderPayment(storeId, current.id),
                    done: t('orders.toast.paid'),
                  });
                },
              },
            ]
          : []),
        ...(CANCELLABLE.has(current.status)
          ? [
              {
                id: 'cancel',
                label: t('orders.action.cancel'),
                primary: false,
                run: () => {
                  setPendingAction('cancel');
                },
              },
            ]
          : []),
      ]
    : [];
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="grid gap-2">
        <Link
          to="/s/$storeId/orders"
          params={{ storeId }}
          className="inline-flex w-fit items-center gap-1 text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} className="icon--directional" />
          {t('orders.detail.back')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-heading-h3">{t('orders.number', { number })}</h1>
              <OrderBadges order={current} />
            </div>
            <p className="text-body-small text-muted-foreground">
              {t('orders.detail.placed', { date: formatOrderTime(locale, current.createdAt) })}
            </p>
          </div>
          {actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {actions.map((action) => (
                <Button
                  key={action.id}
                  variant={action.primary ? 'default' : 'outline'}
                  disabled={change.isPending}
                  onClick={action.run}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      </header>
      {!canEdit && store.data && <Alert variant="info" title={t('orders.detail.readOnly')} />}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="grid gap-4">
          <Card>
            <CardHeader title={t('orders.detail.items', { count: itemCount })} />
            <CardContent>
              <ul className="divide-y divide-border">
                {current.lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="grid gap-1">
                      <span className="text-label-default">{line.productTitle}</span>
                      {line.variantTitle && (
                        <span className="text-body-small text-muted-foreground">
                          {line.variantTitle}
                        </span>
                      )}
                    </div>
                    <div className="grid justify-items-end gap-1 text-body-default tabular-nums">
                      <span className="text-body-small text-muted-foreground">
                        {t('orders.detail.unitPrice', {
                          price: formatOrderMoney(locale, line.unitPrice, current.currency),
                          quantity: line.quantity,
                        })}
                      </span>
                      <span>{formatOrderMoney(locale, line.lineTotal, current.currency)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <OrderPaymentCard order={current} />
          <OrderTimelineCard
            order={current}
            canEdit={canEdit}
            pending={change.isPending}
            onNote={async (note) => {
              try {
                await change.mutateAsync({
                  run: () => submitOrderNote(storeId, current.id, note),
                  done: t('orders.toast.noted'),
                });
                return true;
              } catch {
                return false;
              }
            }}
          />
        </div>
        <OrderCustomerCard order={current} />
      </div>
      <Dialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null);
        }}
      >
        <DialogContent
          title={
            pendingAction === 'cancel'
              ? t('orders.cancel.title', { number })
              : t('orders.confirmPrompt.title', { number })
          }
          description={
            pendingAction === 'cancel' ? t('orders.cancel.body') : t('orders.confirmPrompt.body')
          }
          closeLabel={t('common.close')}
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setPendingAction(null);
                }}
              >
                {pendingAction === 'cancel' ? t('orders.cancel.keep') : t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant={pendingAction === 'cancel' ? 'destructive' : 'default'}
                disabled={change.isPending}
                onClick={() => {
                  change.mutate(
                    pendingAction === 'cancel'
                      ? {
                          run: () => submitOrderCancellation(storeId, current.id, reason),
                          done: t('orders.toast.cancelled'),
                        }
                      : {
                          run: () => submitOrderConfirmation(storeId, current.id),
                          done: t('orders.toast.confirmed'),
                        },
                  );
                }}
              >
                {pendingAction === 'cancel'
                  ? t('orders.cancel.confirm')
                  : t('orders.action.confirm')}
              </Button>
            </>
          }
        >
          {pendingAction === 'cancel' && (
            <FormField label={t('orders.cancel.reason')}>
              <Textarea
                rows={3}
                maxLength={MAX_REASON}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                }}
              />
            </FormField>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
