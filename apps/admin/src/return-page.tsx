/**
 * A return (Figma 60; P4-07c): its number and status, the order it came from, its items and
 * reason, the customer, its timeline, and the next step: approve or decline, receive (its
 * items back to a location or not), refund (58) and close. The AI recommendation, warranty
 * window, customer's note and photos, exchange and store credit of the design come later (the
 * owner's decision).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  Icon,
  Radio,
  RadioGroup,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { fetchProductStore } from './catalog-reads.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import { RefundDialog, describeRefundable } from './order-dialogs.tsx';
import { describeRefundToast } from './order-page.tsx';
import { RETURN_STATUS_VARIANTS, useOrderChange } from './order-parts.tsx';
import { buildStoreOrderQueryKey, type StoreOrderRecord } from './orders-api.ts';
import { formatOrderMoney, formatOrderTime } from './orders-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { readStoreIdParam } from './store-route.ts';
import {
  formatReturnNumber,
  requestFulfillmentLocations,
  requestStoreReturn,
  submitOrderPartStep,
  submitOrderRefund,
  submitReturnReceipt,
  type FulfillmentLocationRecord,
} from './returns-api.ts';

/** "Don't restock" among the receipt's choices. */
const NO_RESTOCK = 'none';

/** The dialog waiting to open. */
type PendingDialog = 'receive' | 'refund' | null;

/**
 * Reads the return's id from the address.
 *
 * @param params - The route's parameters.
 * @returns The return's id, or `''`.
 */
function readReturnIdParam(params: unknown): string {
  const value = (params as { returnId?: unknown } | null)?.returnId;
  return typeof value === 'string' ? value : '';
}

/**
 * Screen 60 with the orders' messages.
 *
 * @returns The page.
 */
export function ReturnPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <ReturnScreen />
    </I18nScope>
  );
}

/**
 * The return's timeline, newest first: its own steps, and the order's delivery and placing.
 *
 * @param order - The order.
 * @param sentBack - The return.
 * @returns Each step's message key and time.
 */
function listReturnSteps(
  order: StoreOrderRecord,
  sentBack: StoreOrderRecord['returns'][number],
): { key: string; at: string }[] {
  const delivered = order.fulfillments
    .map((shipment) => shipment.deliveredAt)
    .filter((at): at is string => at !== null)
    .sort()
    .at(-1);
  const steps: { key: string; at: string | null | undefined }[] = [
    {
      key: sentBack.status === 'declined' ? 'return.timeline.declined' : 'return.timeline.closed',
      at: sentBack.closedAt,
    },
    { key: 'return.timeline.received', at: sentBack.receivedAt },
    { key: 'return.timeline.requested', at: sentBack.createdAt },
    { key: 'return.timeline.delivered', at: delivered },
    { key: 'return.timeline.placed', at: order.createdAt },
  ];
  return steps.filter((step): step is { key: string; at: string } => Boolean(step.at));
}

/**
 * The receipt dialog: back to one of the store's locations, or not restocked.
 *
 * @param props - The return's number, the locations, and the save.
 * @param props.number - The return's number, as shown.
 * @param props.places - The store's locations.
 * @param props.pending - Whether it is being saved.
 * @param props.onClose - Closes it.
 * @param props.onSubmit - Receives the return at a location, or `null`.
 * @returns The dialog.
 */
function ReceiveDialog({
  number,
  places,
  pending,
  onClose,
  onSubmit,
}: {
  readonly number: string;
  readonly places: readonly FulfillmentLocationRecord[];
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (locationId: string | null) => void;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const [choice, setChoice] = useState(places[0]?.locationId ?? NO_RESTOCK);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('return.receiveTitle', { number })}
        description={t('return.receiveBody')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                onSubmit(choice === NO_RESTOCK ? null : choice);
              }}
            >
              {t('return.receive')}
            </Button>
          </>
        }
      >
        <RadioGroup value={choice} onValueChange={setChoice} aria-label={t('return.receiveBody')}>
          {places.map((place) => (
            <Radio
              key={place.locationId}
              value={place.locationId}
              label={t('return.restockTo', { location: place.name })}
            />
          ))}
          <Radio value={NO_RESTOCK} label={t('return.noRestock')} />
        </RadioGroup>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The return page (60).
 *
 * @returns The page.
 */
function ReturnScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const returnId = readReturnIdParam(params);
  const [pending, setPending] = useState<PendingDialog>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const returnKey = ['storeReturn', storeId, returnId];
  const order = useQuery({
    queryKey: returnKey,
    queryFn: () => requestStoreReturn(storeId, returnId),
    retry: (count, error) =>
      !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3,
  });
  const places = useQuery({
    queryKey: ['orderFulfillmentLocations', storeId, order.data?.id ?? ''],
    queryFn: () => requestFulfillmentLocations(storeId, order.data?.id ?? ''),
    enabled: Boolean(order.data),
  });
  const orderKey = buildStoreOrderQueryKey(storeId, order.data?.id ?? '');
  const change = useOrderChange(storeId, [returnKey, orderKey], () => {
    setPending(null);
  });
  const permissions = store.data?.permissions;
  const canEdit = hasAccess(
    permissions?.find((row) => row.area === 'orders'),
    'edit',
  );
  const canRefund = hasAccess(
    permissions?.find((row) => row.area === 'refunds'),
    'edit',
  );
  const sentBack = order.data?.returns.find((candidate) => candidate.id === returnId);
  if (!order.data || !sentBack) {
    const missing = order.error instanceof GraphqlRequestError && order.error.code === 'NOT_FOUND';
    return (
      <section className="p-4 md:p-6">
        <EditorLoadState
          missing={missing}
          failed={Boolean(order.error) && !missing}
          errorTitle={t('return.error')}
          cards={3}
        />
      </section>
    );
  }
  const current = order.data;
  const number = formatReturnNumber(sentBack.number);
  const submitStep = (name: Parameters<typeof submitOrderPartStep>[0], done: string) => {
    change.mutate({
      run: () => submitOrderPartStep(name, storeId, current.id, sentBack.id),
      done,
    });
  };
  const paid = current.paymentStatus === 'paid' || current.paymentStatus === 'partially_refunded';
  const restockedAt = (places.data ?? []).find(
    (place) => place.locationId === sentBack.restockLocationId,
  );
  return (
    <section className="grid grid-cols-1 gap-4 p-4 md:p-6">
      <header className="grid gap-2">
        <Link
          to="/s/$storeId/orders/returns"
          params={{ storeId }}
          className="inline-flex w-fit items-center gap-1 text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} className="icon--directional" />
          {t('return.back')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-heading-h3">{t('return.title', { number })}</h1>
              <Badge variant={RETURN_STATUS_VARIANTS[sentBack.status]}>
                {t(`returnStatus.${sentBack.status}`)}
              </Badge>
            </div>
            <p className="text-body-small text-muted-foreground">
              {t('return.subtitle', {
                order: String(current.number),
                date: formatOrderTime(locale, sentBack.createdAt),
              })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && sentBack.status === 'requested' && (
              <>
                <Button
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() => {
                    submitStep('rejectOrderReturn', t('return.toast.rejected'));
                  }}
                >
                  {t('return.reject')}
                </Button>
                <Button
                  disabled={change.isPending}
                  onClick={() => {
                    submitStep('approveOrderReturn', t('return.toast.approved'));
                  }}
                >
                  <Icon name="check" size={16} />
                  {t('return.approve')}
                </Button>
              </>
            )}
            {canEdit && sentBack.status === 'approved' && (
              <Button
                disabled={change.isPending || !places.data}
                onClick={() => {
                  setPending('receive');
                }}
              >
                {t('return.receive')}
              </Button>
            )}
            {sentBack.status === 'received' && (
              <>
                {canRefund && paid && describeRefundable(current).amount > 0 && (
                  <Button
                    variant="outline"
                    disabled={change.isPending}
                    onClick={() => {
                      setPending('refund');
                    }}
                  >
                    {t('return.refund')}
                  </Button>
                )}
                {canEdit && (
                  <Button
                    disabled={change.isPending}
                    onClick={() => {
                      submitStep('closeOrderReturn', t('return.toast.closed'));
                    }}
                  >
                    {t('return.close')}
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </header>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <Card>
          <CardHeader title={t('return.items')} />
          <CardContent className="grid gap-4">
            <ul className="divide-y divide-border">
              {sentBack.lines.map((item) => {
                const line = current.lines.find((candidate) => candidate.id === item.orderLineId);
                return (
                  <li
                    key={item.orderLineId}
                    className="flex justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="grid gap-1">
                      <span className="text-label-default">{line?.productTitle}</span>
                      {line?.variantTitle && (
                        <span className="text-body-small text-muted-foreground">
                          {line.variantTitle}
                        </span>
                      )}
                    </div>
                    <span className="text-body-default tabular-nums">
                      {t('orders.detail.unitPrice', {
                        price: formatOrderMoney(locale, line?.unitPrice ?? 0, current.currency),
                        quantity: item.quantity,
                      })}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="grid gap-1 rounded-md bg-muted p-3">
              <p className="text-body-small text-muted-foreground">{t('return.reason')}</p>
              <p className="whitespace-pre-wrap text-body-default">{sentBack.reason}</p>
            </div>
            {sentBack.receivedAt && (
              <p className="text-body-small text-muted-foreground">
                {restockedAt
                  ? t('return.restockedAt', { location: restockedAt.name })
                  : t('return.notRestocked')}
              </p>
            )}
          </CardContent>
        </Card>
        <div className="grid gap-4">
          <Card>
            <CardHeader title={t('return.customer')} />
            <CardContent className="grid gap-1 text-body-default">
              <p className="text-label-default">
                {current.shippingAddress.firstName} {current.shippingAddress.lastName}
              </p>
              <Link
                to="/s/$storeId/orders/$orderId"
                params={{ storeId, orderId: current.id }}
                className="text-body-small underline-offset-4 hover:underline"
              >
                {t('return.customerOrder', { number: String(current.number) })}
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('return.timeline')} />
            <CardContent>
              <ol className="grid gap-3">
                {listReturnSteps(current, sentBack).map((entry) => (
                  <li key={entry.key} className="flex justify-between gap-4 text-body-default">
                    <span>{t(entry.key as 'return.timeline.placed')}</span>
                    <time
                      dateTime={entry.at}
                      className="shrink-0 text-body-small whitespace-nowrap text-muted-foreground"
                    >
                      {formatOrderTime(locale, entry.at)}
                    </time>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
      {pending === 'receive' && places.data && (
        <ReceiveDialog
          number={number}
          places={places.data}
          pending={change.isPending}
          onClose={() => {
            setPending(null);
          }}
          onSubmit={(locationId) => {
            change.mutate({
              run: () => submitReturnReceipt(storeId, current.id, sentBack.id, locationId),
              done: t('return.toast.received'),
            });
          }}
        />
      )}
      {pending === 'refund' && (
        <RefundDialog
          order={current}
          returnId={sentBack.id}
          open
          pending={change.isPending}
          onClose={() => {
            setPending(null);
          }}
          onSubmit={(input) => {
            change.mutate({
              run: () => submitOrderRefund(storeId, current.id, input),
              done: (changed) => describeRefundToast(changed, t, locale),
            });
          }}
        />
      )}
    </section>
  );
}
