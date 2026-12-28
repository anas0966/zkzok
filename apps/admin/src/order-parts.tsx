/**
 * The parts of an order after it ships (P4-07c): its shipments with "Mark delivered", its
 * returns and refunds (a refund awaiting approval answered here), and the units field the
 * fulfilment page and the return and refund dialogs share.
 * @module admin
 */
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Card, CardContent, CardHeader, Input, Textarea, useToast } from '@zkzok/ui';
import { useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
import type { OrdersCatalog } from './messages.ts';
import { type StoreOrderRecord } from './orders-api.ts';
import { buildOrderListQueryKey } from './orders-list-api.ts';
import { formatOrderMoney, formatOrderTime } from './orders-page.tsx';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import {
  buildStoreReturnsQueryKey,
  formatReturnNumber,
  type OrderPartStep,
} from './returns-api.ts';

/** The badge of each return status. */
export const RETURN_STATUS_VARIANTS = {
  requested: 'warning',
  approved: 'info',
  declined: 'secondary',
  received: 'success',
  closed: 'secondary',
} as const;

/** The badge of each refund status. */
const REFUND_STATUS_VARIANTS = {
  pending_approval: 'warning',
  processing: 'info',
  completed: 'success',
  declined: 'secondary',
  failed: 'destructive',
} as const;

/**
 * Reads units typed in a field: a whole number from 0 to the most allowed.
 *
 * @param text - What was typed.
 * @param max - The most allowed.
 * @returns The units.
 */
export function readUnitsInput(text: string, max: number): number {
  const units = Number.parseInt(text, 10);
  return Number.isNaN(units) ? 0 : Math.min(Math.max(units, 0), max);
}

/**
 * Units of a line to take: a number field with "of N" beside it.
 *
 * @param props - The field's name, value, most allowed and change handler.
 * @param props.label - Names the field for assistive technology.
 * @param props.value - The units.
 * @param props.max - The most allowed.
 * @param props.onChange - Takes the new units.
 * @returns The field.
 */
export function LineUnitsField({
  label,
  value,
  max,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly max: number;
  readonly onChange: (units: number) => void;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        aria-label={label}
        value={String(value)}
        disabled={max === 0}
        onChange={(event) => {
          onChange(readUnitsInput(event.target.value, max));
        }}
        className="w-20 tabular-nums"
      />
      <span className="text-body-small whitespace-nowrap text-muted-foreground">
        {t('orders.ofCount', { count: max })}
      </span>
    </div>
  );
}

/**
 * Names a part's items: "title × units", one after another.
 *
 * @param order - The order, for its lines' titles.
 * @param lines - The part's lines.
 * @param locale - The language, for the separator.
 * @returns The text.
 */
export function describeOrderPartItems(
  order: StoreOrderRecord,
  lines: readonly { readonly orderLineId: string; readonly quantity: number }[],
  locale: string,
): string {
  return lines
    .map((item) => {
      const line = order.lines.find((candidate) => candidate.id === item.orderLineId);
      return `${line?.productTitle ?? ''} × ${String(item.quantity)}`;
    })
    .join(locale === 'ar' ? '، ' : ', ');
}

/**
 * The shipments card (17 after P4-07): each shipment's location, items, carrier and tracking
 * number, and "Mark delivered" until it is; a label's tracking status, tracking page and label,
 * and the cash the courier collects with whether it was remitted (P5-08).
 *
 * @param props - The order, the locations' names, and the delivery action.
 * @param props.order - The order's shipments.
 * @param props.locationNames - Each location's name by id.
 * @param props.canEdit - Whether the member may mark a shipment delivered.
 * @param props.pending - Whether a change is being saved.
 * @param props.onDelivered - Marks a shipment delivered.
 * @returns The card.
 */
export function OrderShipmentsCard({
  order,
  locationNames,
  canEdit,
  pending,
  onDelivered,
}: {
  readonly order: StoreOrderRecord;
  readonly locationNames: ReadonlyMap<string, string>;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly onDelivered: (fulfillmentId: string) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <Card>
      <CardHeader title={t('shipments.title')} />
      <CardContent>
        <ol className="divide-y divide-border">
          {order.fulfillments.map((shipment, index) => (
            <li key={shipment.id} className="grid gap-2 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-label-default">
                    {t('shipments.item', {
                      index: index + 1,
                      location: locationNames.get(shipment.locationId) ?? '',
                    })}
                  </span>
                  <Badge variant={shipment.status === 'delivered' ? 'success' : 'info'}>
                    {t(`shipments.status.${shipment.status}`)}
                  </Badge>
                </div>
                {canEdit && shipment.status === 'shipped' && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      onDelivered(shipment.id);
                    }}
                  >
                    {t('shipments.markDelivered')}
                  </Button>
                )}
              </div>
              <p className="text-body-default">
                {describeOrderPartItems(order, shipment.lines, locale)}
              </p>
              {(shipment.carrier ?? shipment.trackingNumber) && (
                <p className="text-body-small" dir="auto">
                  {[shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ')}
                </p>
              )}
              <ShipmentCarrierFacts order={order} shipment={shipment} />
              <p className="text-body-small text-muted-foreground">
                {shipment.deliveredAt
                  ? t('shipments.delivered', {
                      date: formatOrderTime(locale, shipment.deliveredAt),
                    })
                  : t('shipments.shipped', { date: formatOrderTime(locale, shipment.createdAt) })}
              </p>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

/**
 * A label's facts on a shipment (P5-08): the carrier's last tracking status, links to its
 * tracking page and to the label, and the cash collected on delivery with its remittance.
 *
 * @param props - The order (its currency) and the shipment.
 * @param props.order - The order.
 * @param props.shipment - The shipment.
 * @returns The facts, or nothing for a shipment without a label or cash to collect.
 */
function ShipmentCarrierFacts({
  order,
  shipment,
}: {
  readonly order: StoreOrderRecord;
  readonly shipment: StoreOrderRecord['fulfillments'][number];
}): React.JSX.Element | null {
  const { t, locale } = useI18n<OrdersCatalog>();
  if (!shipment.carrierAppId && shipment.codAmount == null) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-body-small">
      {shipment.trackingStatus && (
        <Badge
          variant={
            shipment.trackingStatus === 'failedAttempt' || shipment.trackingStatus === 'returned'
              ? 'destructive'
              : 'secondary'
          }
        >
          {t(`shipments.tracking.${shipment.trackingStatus}`)}
        </Badge>
      )}
      {shipment.trackingUrl && (
        <a
          href={shipment.trackingUrl}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          {t('shipments.trackLink')}
        </a>
      )}
      {shipment.labelUrl && (
        <a
          href={shipment.labelUrl}
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-4"
        >
          {t('shipments.labelLink')}
        </a>
      )}
      {shipment.codAmount != null && (
        <span className="text-muted-foreground">
          {shipment.remittedAt
            ? t('shipments.codRemitted', {
                amount: formatOrderMoney(locale, shipment.codAmount, order.currency),
                date: formatOrderTime(locale, shipment.remittedAt),
              })
            : t('shipments.codWaiting', {
                amount: formatOrderMoney(locale, shipment.codAmount, order.currency),
              })}
        </span>
      )}
    </div>
  );
}

/**
 * The returns and refunds card: each return (to its page) and each refund, a refund awaiting
 * approval with "Approve" and "Decline".
 *
 * @param props - The order, the store, and the refund answer.
 * @param props.order - The order's returns and refunds.
 * @param props.storeId - The store, for the returns' links.
 * @param props.canRefund - Whether the member may answer a refund.
 * @param props.pending - Whether a change is being saved.
 * @param props.onRefundStep - Approves or declines a refund.
 * @returns The card.
 */
export function OrderReturnsCard({
  order,
  storeId,
  canRefund,
  pending,
  onRefundStep,
}: {
  readonly order: StoreOrderRecord;
  readonly storeId: string;
  readonly canRefund: boolean;
  readonly pending: boolean;
  readonly onRefundStep: (step: OrderPartStep, refundId: string) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <Card>
      <CardHeader title={t('parts.returns')} />
      <CardContent className="grid gap-4">
        {order.returns.length > 0 && (
          <ul className="divide-y divide-border">
            {order.returns.map((sentBack) => (
              <li key={sentBack.id} className="flex flex-wrap items-center gap-2 py-2">
                <Link
                  to="/s/$storeId/orders/returns/$returnId"
                  params={{ storeId, returnId: sentBack.id }}
                  className="text-label-default underline-offset-4 hover:underline"
                >
                  {formatReturnNumber(sentBack.number)}
                </Link>
                <Badge variant={RETURN_STATUS_VARIANTS[sentBack.status]}>
                  {t(`returnStatus.${sentBack.status}`)}
                </Badge>
                <span className="text-body-small text-muted-foreground">
                  {describeOrderPartItems(order, sentBack.lines, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {order.refunds.length > 0 && (
          <div className="grid gap-2">
            <h3 className="text-label-default">{t('parts.refunds')}</h3>
            <ul className="divide-y divide-border">
              {order.refunds.map((refund) => (
                <li key={refund.id} className="grid gap-1 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-body-default tabular-nums">
                        {t('parts.refundRow', {
                          amount: formatOrderMoney(locale, refund.amount, order.currency),
                          method: t(`refund.method.${refund.method}`),
                        })}
                      </span>
                      <Badge variant={REFUND_STATUS_VARIANTS[refund.status]}>
                        {t(`refundStatus.${refund.status}`)}
                      </Badge>
                    </div>
                    {canRefund && refund.status === 'pending_approval' && (
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          disabled={pending}
                          onClick={() => {
                            onRefundStep('rejectOrderRefund', refund.id);
                          }}
                        >
                          {t('parts.reject')}
                        </Button>
                        <Button
                          disabled={pending}
                          onClick={() => {
                            onRefundStep('approveOrderRefund', refund.id);
                          }}
                        >
                          {t('parts.approve')}
                        </Button>
                      </div>
                    )}
                  </div>
                  <p className="text-body-small text-muted-foreground">{refund.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** An address as it shows: the order's shipping address or one a customer keeps. */
export interface ShownAddress {
  readonly firstName: string;
  readonly lastName: string;
  readonly company: string | null;
  readonly address1: string;
  readonly address2: string | null;
  readonly city: string;
  readonly region: string | null;
  readonly postalCode: string | null;
  readonly country: string;
}

/**
 * An address: name, company, street, place and country (an order's, or a customer's).
 *
 * @param props - The address.
 * @param props.address - The address.
 * @returns The address.
 */
export function OrderAddressBlock({
  address,
}: {
  readonly address: ShownAddress;
}): React.JSX.Element {
  const { locale } = useI18n<OrdersCatalog>();
  const place = [
    address.city,
    address.region ? (readRegionName(address.region, locale) ?? address.region) : null,
    address.postalCode,
  ]
    .filter(Boolean)
    .join(locale === 'ar' ? '، ' : ', ');
  return (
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
  );
}

/** A change of an order: what runs, the toast it ends with, and the refusal it may meet. */
export interface OrderChange {
  readonly run: () => Promise<StoreOrderRecord>;
  readonly done: string | ((changed: StoreOrderRecord) => string);
  /** The toast of a `FORBIDDEN` answer (a refund answered by a member with a limit). */
  readonly forbidden?: string;
}

/**
 * Changes an order from its page or a return's (17, 60): the answer replaces the order under
 * the page's keys, a toast tells what happened, and the lists are read again. A change refused
 * because the order moved on (`INVALID_STATE`) reads it again as it now is.
 *
 * @param storeId - The store.
 * @param keys - The query keys holding the order.
 * @param onSettled - Closes what opened the change (a dialog).
 * @returns The mutation.
 */
export function useOrderChange(
  storeId: string,
  keys: readonly unknown[][],
  onSettled: () => void,
): UseMutationResult<{ changed: StoreOrderRecord; done: string }, Error, OrderChange> {
  const { t } = useI18n<OrdersCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  return useMutation({
    mutationFn: async (work: OrderChange) => {
      try {
        const changed = await work.run();
        return { changed, done: typeof work.done === 'string' ? work.done : work.done(changed) };
      } catch (error) {
        if (work.forbidden && error instanceof GraphqlRequestError && error.code === 'FORBIDDEN') {
          throw new Error(work.forbidden, { cause: error });
        }
        throw error;
      }
    },
    onSuccess: async ({ changed, done }) => {
      for (const key of keys) queryClient.setQueryData(key, changed);
      onSettled();
      showToast({ variant: 'success', title: done });
      await queryClient.invalidateQueries({ queryKey: buildOrderListQueryKey(storeId) });
      await queryClient.invalidateQueries({ queryKey: buildStoreReturnsQueryKey(storeId) });
    },
    onError: async (error) => {
      onSettled();
      // Changed in the meantime (paid, cancelled by the worker…): show it as it now is.
      if (error instanceof GraphqlRequestError && error.code === 'INVALID_STATE') {
        showToast({ variant: 'info', title: t('orders.toast.stale') });
        for (const key of keys) await queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      showToast({
        variant: 'error',
        title:
          error.cause instanceof GraphqlRequestError ? error.message : t('orders.toast.failed'),
      });
    },
  });
}

/**
 * The team's note box (orders 17, customers 21): a note and "Post"; cleared once saved.
 *
 * @param props - The box's name, placeholder and button, the longest note, and the save.
 * @param props.label - Names the box.
 * @param props.placeholder - What to write.
 * @param props.postLabel - The button.
 * @param props.maxLength - The longest note.
 * @param props.pending - Whether a note is being saved.
 * @param props.onNote - Saves a note; resolves whether it was saved.
 * @returns The form.
 */
export function TeamNoteForm({
  label,
  placeholder,
  postLabel,
  maxLength,
  pending,
  onNote,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly postLabel: string;
  readonly maxLength: number;
  readonly pending: boolean;
  readonly onNote: (note: string) => Promise<boolean>;
}): React.JSX.Element {
  const [note, setNote] = useState('');
  return (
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
        aria-label={label}
        placeholder={placeholder}
        rows={2}
        maxLength={maxLength}
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
        className="flex-1"
      />
      <Button type="submit" variant="outline" disabled={pending || note.trim() === ''}>
        {postLabel}
      </Button>
    </form>
  );
}

/**
 * One entry of a timeline: what happened, its note, and when.
 *
 * @param props - The text, the note, the time, and whether the text stands out.
 * @param props.text - What happened (or who wrote the note).
 * @param props.note - The note, if any.
 * @param props.at - When.
 * @param props.strong - Whether the text stands out (a team note).
 * @returns The entry.
 */
export function TimelineEntry({
  text,
  note,
  at,
  strong,
}: {
  readonly text: string;
  readonly note: string | null;
  readonly at: string;
  readonly strong: boolean;
}): React.JSX.Element {
  const { locale } = useI18n<OrdersCatalog>();
  return (
    <li className="flex justify-between gap-4 text-body-default">
      <div className="grid gap-1">
        <p className={strong ? 'text-label-default' : undefined}>{text}</p>
        {note && (
          <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-body-small">{note}</p>
        )}
      </div>
      <time
        dateTime={at}
        className="shrink-0 text-body-small whitespace-nowrap text-muted-foreground"
      >
        {formatOrderTime(locale, at)}
      </time>
    </li>
  );
}

/**
 * An order's page while it loads, or when it cannot be read: skeleton cards, "not found" for
 * an order of another store or none, or the error with a retry (17, 57, the packing slip).
 *
 * @param props - The read's error and the cards to sketch.
 * @param props.error - The order's (or its page's) read error, if any.
 * @param props.cards - How many skeleton cards.
 * @returns The state.
 */
export function OrderLoadState({
  error,
  cards,
}: {
  readonly error: unknown;
  readonly cards: number;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const missing = error instanceof GraphqlRequestError && error.code === 'NOT_FOUND';
  return (
    <section className="p-4 md:p-6">
      <EditorLoadState
        missing={missing}
        failed={Boolean(error) && !missing}
        errorTitle={t('orders.detail.error')}
        cards={cards}
      />
    </section>
  );
}
