/**
 * An order in the admin (Figma 17, 216 on a phone; P4-06b): its number, status and when it
 * was placed; what was sold; the amounts; the customer, their contact and address; the
 * timeline with the team's notes; and what a member with "orders: edit" does: confirm a
 * cash-on-delivery order by hand, mark a transfer received, cancel with a reason. After it
 * ships (P4-07c): fulfil it (57), its shipments and "Mark delivered", returns, and refunds
 * (58) with "refunds: edit". Editing and printing come later. One column on a phone.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  FormField,
  Icon,
  Textarea,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import {
  buildStoreOrderQueryKey,
  requestStoreOrder,
  submitOrderCancellation,
  submitOrderConfirmation,
  submitOrderNote,
  submitOrderPayment,
  type StoreOrderRecord,
} from './orders-api.ts';
import { RefundDialog, ReturnDialog, describeRefundable } from './order-dialogs.tsx';
import {
  OrderAddressBlock,
  OrderReturnsCard,
  OrderShipmentsCard,
  TeamNoteForm,
  TimelineEntry,
  useOrderChange,
} from './order-parts.tsx';
import { OrderBadges, formatOrderMoney, formatOrderTime } from './orders-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './store-route.ts';
import {
  formatReturnNumber,
  requestFulfillmentLocations,
  submitFulfillmentDelivered,
  submitOrderPartStep,
  submitOrderRefund,
  submitOrderReturn,
} from './returns-api.ts';

/** The statuses an order may be cancelled from (fulfilled ones are returned, P4-07). */
const CANCELLABLE = new Set(['unconfirmed', 'awaiting_payment', 'confirmed']);

/** The longest cancellation reason and team note (as the API). */
const MAX_REASON = 500;
const MAX_NOTE = 2000;

/** The action waiting for its dialog. */
type PendingAction = 'cancel' | 'confirm' | 'return' | 'refund' | null;

/**
 * The toast after a refund is recorded: done, or sent for approval.
 *
 * @param changed - The order after it.
 * @param t - The messages.
 * @param locale - The language, for the amount.
 * @returns The toast's text.
 */
export function describeRefundToast(
  changed: StoreOrderRecord,
  t: ReturnType<typeof useI18n<OrdersCatalog>>['t'],
  locale: ReturnType<typeof useI18n<OrdersCatalog>>['locale'],
): string {
  const refund = changed.refunds.at(-1);
  const amount = formatOrderMoney(locale, refund?.amount ?? 0, changed.currency);
  return refund?.status === 'pending_approval'
    ? t('refund.toast.requested', { amount })
    : t('refund.toast.done', { amount });
}

/**
 * Reads the order's id from the address.
 *
 * @param params - The route's parameters.
 * @returns The order's id, or `''`.
 */
export function readOrderIdParam(params: unknown): string {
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
          {order.refunded > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{t('orders.detail.refunded')}</dt>
              <dd className="tabular-nums">−{formatAmount(order.refunded)}</dd>
            </div>
          )}
        </dl>
        {order.paymentAttempts.length > 0 && <OrderPaymentAttempts order={order} />}
      </CardContent>
    </Card>
  );
}

/** Each card payment attempt's badge (P5-05). */
const ATTEMPT_STATUS_VARIANTS = {
  pending: 'warning',
  requiresAction: 'info',
  succeeded: 'success',
  failed: 'destructive',
  canceled: 'secondary',
} as const;

/**
 * A card order's payment attempts through its app (P5-05): each try, its state, and why the
 * last card did not go through, in the provider's words.
 *
 * @param props - The order.
 * @param props.order - Its attempts.
 * @returns The list.
 */
function OrderPaymentAttempts({ order }: { readonly order: StoreOrderRecord }): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <section
      className="mt-4 grid gap-2 border-t border-border pt-4"
      aria-labelledby="payment-attempts"
    >
      <h3 id="payment-attempts" className="text-label-default">
        {t('orders.attempts.title')}
      </h3>
      <ul className="grid gap-2">
        {order.paymentAttempts.map((attempt) => (
          <li
            key={attempt.attempt}
            className="flex flex-wrap items-center justify-between gap-2 text-body-default"
          >
            <span className="grid gap-0.5">
              <span>
                {t('orders.attempts.row', {
                  number: String(attempt.attempt),
                  app: attempt.appName,
                })}
              </span>
              <span className="text-body-small text-muted-foreground">
                {[
                  formatOrderTime(locale, attempt.createdAt),
                  attempt.failureCode
                    ? t('orders.attempts.reason', { code: attempt.failureCode })
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <span className="tabular-nums">
                {formatOrderMoney(locale, attempt.amount, attempt.currency)}
              </span>
              <Badge variant={ATTEMPT_STATUS_VARIANTS[attempt.status]}>
                {t(`orders.attempts.status.${attempt.status}`)}
              </Badge>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The customer card: contact, consent, the address and their note.
 *
 * @param props - The order, the store, and whether the member may open its customer.
 * @param props.order - Its contact and address.
 * @param props.storeId - The store.
 * @param props.canViewCustomer - Whether the name links to the customer (customers: view).
 * @returns The card.
 */
function OrderCustomerCard({
  order,
  storeId,
  canViewCustomer,
}: {
  readonly order: StoreOrderRecord;
  readonly storeId: string;
  readonly canViewCustomer: boolean;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const address = order.shippingAddress;
  const name = `${address.firstName} ${address.lastName}`;
  return (
    <Card>
      <CardHeader title={t('orders.detail.customer')} />
      <CardContent className="grid gap-4 text-body-default">
        <div className="grid gap-1">
          <p className="text-label-default">
            {order.customerId && canViewCustomer ? (
              // The customer of the order's phone (P4-08b).
              <Link
                to="/s/$storeId/customers/$customerId"
                params={{ storeId, customerId: order.customerId }}
                className="underline-offset-4 hover:underline"
              >
                {name}
              </Link>
            ) : (
              name
            )}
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
          <OrderAddressBlock address={order.shippingAddress} />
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
  const { t } = useI18n<OrdersCatalog>();
  return (
    <Card>
      <CardHeader title={t('orders.timeline.title')} />
      <CardContent className="grid gap-4">
        {canEdit && (
          <TeamNoteForm
            label={t('orders.timeline.noteLabel')}
            placeholder={t('orders.timeline.notePlaceholder')}
            postLabel={t('orders.timeline.post')}
            maxLength={MAX_NOTE}
            pending={pending}
            onNote={onNote}
          />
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
              <TimelineEntry
                key={event.id}
                text={text}
                note={event.note}
                at={event.createdAt}
                strong={event.kind === 'note'}
              />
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
  const canRefund = hasAccess(
    store.data?.permissions.find((row) => row.area === 'refunds'),
    'edit',
  );
  const shipped = (order.data?.fulfillments.length ?? 0) > 0;
  const places = useQuery({
    queryKey: ['orderFulfillmentLocations', storeId, orderId],
    queryFn: () => requestFulfillmentLocations(storeId, orderId),
    enabled: shipped,
  });
  const locationNames = new Map(
    (places.data ?? []).map((place) => [place.locationId, place.name] as const),
  );
  const change = useOrderChange(storeId, [key], () => {
    setPendingAction(null);
    setReason('');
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
  const refundable = describeRefundable(current);
  const returnable = current.lines.some((line) => line.fulfilledQuantity > line.returnedQuantity);
  const paid = current.paymentStatus === 'paid' || current.paymentStatus === 'partially_refunded';
  const canFulfill =
    canEdit && current.status === 'confirmed' && current.fulfillmentStatus !== 'fulfilled';
  const later = [
    ...(canEdit && current.status === 'confirmed' && returnable
      ? [
          {
            id: 'return',
            label: t('orders.action.return'),
            primary: false,
            run: () => {
              setPendingAction('return');
            },
          },
        ]
      : []),
    ...(canRefund && paid && refundable.amount > 0
      ? [
          {
            id: 'refund',
            label: t('orders.action.refund'),
            primary: false,
            run: () => {
              setPendingAction('refund');
            },
          },
        ]
      : []),
  ];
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
          {actions.length + later.length > 0 || canFulfill ? (
            <div className="flex flex-wrap gap-2">
              {canFulfill && (
                <Button asChild>
                  <Link
                    to="/s/$storeId/orders/$orderId/fulfill"
                    params={{ storeId, orderId: current.id }}
                  >
                    {t('orders.action.fulfill')}
                  </Link>
                </Button>
              )}
              {[...actions, ...later].map((action) => (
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
          ) : null}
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
          {current.fulfillments.length > 0 && (
            <OrderShipmentsCard
              order={current}
              locationNames={locationNames}
              canEdit={canEdit}
              pending={change.isPending}
              onDelivered={(fulfillmentId) => {
                change.mutate({
                  run: () => submitFulfillmentDelivered(storeId, current.id, fulfillmentId),
                  done: t('shipments.toast.delivered'),
                });
              }}
            />
          )}
          {current.returns.length + current.refunds.length > 0 && (
            <OrderReturnsCard
              order={current}
              storeId={storeId}
              canRefund={canRefund}
              pending={change.isPending}
              onRefundStep={(step, refundId) => {
                change.mutate({
                  run: () => submitOrderPartStep(step, storeId, current.id, refundId),
                  done:
                    step === 'approveOrderRefund'
                      ? t('parts.toast.refundApproved')
                      : t('parts.toast.refundRejected'),
                  forbidden: t('parts.toast.forbidden'),
                });
              }}
            />
          )}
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
        <OrderCustomerCard
          order={current}
          storeId={storeId}
          canViewCustomer={hasAccess(
            store.data?.permissions.find((row) => row.area === 'customers'),
            'view',
          )}
        />
      </div>
      {pendingAction === 'return' && (
        <ReturnDialog
          order={current}
          open
          pending={change.isPending}
          onClose={() => {
            setPendingAction(null);
          }}
          onSubmit={(input) => {
            change.mutate({
              run: () => submitOrderReturn(storeId, current.id, input),
              done: (changed) =>
                t('returnDialog.toast', {
                  number: formatReturnNumber(changed.returns.at(-1)?.number ?? 0),
                }),
            });
          }}
        />
      )}
      {pendingAction === 'refund' && (
        <RefundDialog
          order={current}
          open
          pending={change.isPending}
          onClose={() => {
            setPendingAction(null);
          }}
          onSubmit={(input) => {
            change.mutate({
              run: () => submitOrderRefund(storeId, current.id, input),
              done: (changed) => describeRefundToast(changed, t, locale),
            });
          }}
        />
      )}
      <Dialog
        open={pendingAction === 'cancel' || pendingAction === 'confirm'}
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
