/**
 * Fulfilling an order (Figma 57; P4-07c): the location it ships from, the units of each line
 * left to ship with what is on hand there, the carrier and tracking number typed by hand, where
 * it goes, and a summary. Shipping labels, packing slips and splitting across locations come
 * with the carriers' apps; one shipment leaves one location (the owner's decision).
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  FormField,
  Icon,
  Input,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import { readOrderIdParam } from './order-page.tsx';
import { LineUnitsField, OrderAddressBlock } from './order-parts.tsx';
import { buildStoreOrderQueryKey, requestStoreOrder, type StoreOrderRecord } from './orders-api.ts';
import { buildOrderListQueryKey } from './orders-list-api.ts';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { readStoreIdParam } from './store-route.ts';
import {
  requestFulfillmentLocations,
  submitOrderFulfillment,
  type FulfillmentLocationRecord,
} from './returns-api.ts';

/** The longest carrier name and tracking number (as the API). */
const MAX_TRACKING = 100;

/**
 * Screen 57 with the orders' messages.
 *
 * @returns The page.
 */
export function FulfillPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <FulfillScreen />
    </I18nScope>
  );
}

/**
 * The units of each line still to ship.
 *
 * @param order - The order.
 * @returns Units per line.
 */
function listUnitsLeft(order: StoreOrderRecord): Record<string, number> {
  return Object.fromEntries(
    order.lines.map((line) => [line.id, line.quantity - line.fulfilledQuantity]),
  );
}

/**
 * The fulfilment page (57).
 *
 * @returns The page.
 */
function FulfillScreen(): React.JSX.Element {
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const orderId = readOrderIdParam(params);
  const { t } = useI18n<OrdersCatalog>();
  const order = useQuery({
    queryKey: buildStoreOrderQueryKey(storeId, orderId),
    queryFn: () => requestStoreOrder(storeId, orderId),
    retry: (count, error) =>
      !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3,
  });
  const places = useQuery({
    queryKey: ['orderFulfillmentLocations', storeId, orderId],
    queryFn: () => requestFulfillmentLocations(storeId, orderId),
  });
  if (!order.data || !places.data) {
    const missing = order.error instanceof GraphqlRequestError && order.error.code === 'NOT_FOUND';
    return (
      <section className="p-4 md:p-6">
        <EditorLoadState
          missing={missing}
          failed={Boolean(order.error ?? places.error) && !missing}
          errorTitle={t('orders.detail.error')}
          cards={3}
        />
      </section>
    );
  }
  return <FulfillForm storeId={storeId} order={order.data} places={places.data} />;
}

/**
 * The fulfilment form once the order and its locations are read.
 *
 * @param props - The store, the order and where it can ship from.
 * @param props.storeId - The store.
 * @param props.order - The order.
 * @param props.places - The store's locations with the lines' units there.
 * @returns The form.
 */
function FulfillForm({
  storeId,
  order,
  places,
}: {
  readonly storeId: string;
  readonly order: StoreOrderRecord;
  readonly places: readonly FulfillmentLocationRecord[];
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [locationId, setLocationId] = useState(places[0]?.locationId ?? '');
  const [units, setUnits] = useState(() => listUnitsLeft(order));
  const [carrier, setCarrier] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const place = places.find((candidate) => candidate.locationId === locationId);
  const left = listUnitsLeft(order);
  const readOnHand = (lineId: string) =>
    place?.lines.find((line) => line.orderLineId === lineId)?.onHand ?? null;
  const chosen = order.lines.filter((line) => (units[line.id] ?? 0) > 0);
  const short = chosen.some((line) => {
    const onHand = readOnHand(line.id);
    return onHand !== null && onHand < (units[line.id] ?? 0);
  });
  const total = order.lines.reduce((sum, line) => sum + (left[line.id] ?? 0), 0);
  const count = chosen.reduce((sum, line) => sum + (units[line.id] ?? 0), 0);
  const key = buildStoreOrderQueryKey(storeId, order.id);
  const fulfil = useMutation({
    mutationFn: () =>
      submitOrderFulfillment(storeId, order.id, {
        locationId,
        lines: chosen.map((line) => ({ orderLineId: line.id, quantity: units[line.id] ?? 0 })),
        ...(carrier.trim() ? { carrier } : {}),
        ...(trackingNumber.trim() ? { trackingNumber } : {}),
      }),
    onSuccess: async (changed) => {
      queryClient.setQueryData(key, changed);
      showToast({ variant: 'success', title: t('fulfill.toast.done') });
      await queryClient.invalidateQueries({ queryKey: buildOrderListQueryKey(storeId) });
      await navigate({ to: '/s/$storeId/orders/$orderId', params: { storeId, orderId: order.id } });
    },
    onError: async (error) => {
      if (error instanceof GraphqlRequestError && error.code === 'OUT_OF_STOCK') {
        const line = order.lines.find((candidate) => candidate.variantId === error.field);
        showToast({
          variant: 'error',
          title: t('fulfill.error.outOfStock', { title: line?.productTitle ?? '' }),
        });
        await queryClient.invalidateQueries({ queryKey: ['orderFulfillmentLocations'] });
        return;
      }
      if (
        error instanceof GraphqlRequestError &&
        (error.code === 'INVALID_STATE' || error.field === 'lines')
      ) {
        showToast({ variant: 'info', title: t('fulfill.error.stale') });
        const fresh = await requestStoreOrder(storeId, order.id);
        queryClient.setQueryData(key, fresh);
        setUnits(listUnitsLeft(fresh));
        return;
      }
      showToast({ variant: 'error', title: t('orders.toast.failed') });
    },
  });
  const blocked =
    order.status !== 'confirmed'
      ? 'fulfill.unavailable'
      : total === 0
        ? 'fulfill.nothingLeft'
        : null;
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="grid gap-2">
        <Link
          to="/s/$storeId/orders/$orderId"
          params={{ storeId, orderId: order.id }}
          className="inline-flex w-fit items-center gap-1 text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} className="icon--directional" />
          {t('orders.number', { number: String(order.number) })}
        </Link>
        <h1 className="text-heading-h3">{t('fulfill.title')}</h1>
        <p className="text-body-small text-muted-foreground">
          {t('fulfill.subtitle', {
            number: String(order.number),
            customer: `${order.shippingAddress.firstName} ${order.shippingAddress.lastName}`,
            rate: order.shippingRate.name,
          })}
        </p>
      </header>
      {blocked && <Alert variant="info" title={t(blocked)} />}
      {!blocked && places.length === 0 && (
        <Alert variant="warning" title={t('fulfill.noLocations')} />
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="grid gap-4">
          <Card>
            <CardHeader title={t('fulfill.items')} />
            <CardContent className="grid gap-4">
              {places.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-label-default">{t('fulfill.location')}</span>
                  <FilterSelect
                    label={t('fulfill.location')}
                    value={locationId}
                    onChange={setLocationId}
                    options={places.map((candidate) => [candidate.locationId, candidate.name])}
                    className="w-56"
                  />
                </div>
              )}
              <ul className="divide-y divide-border">
                {order.lines.map((line) => {
                  const onHand = readOnHand(line.id);
                  const lineShort = onHand !== null && onHand < (units[line.id] ?? 0);
                  return (
                    <li
                      key={line.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="grid gap-1">
                        <span className="text-label-default">{line.productTitle}</span>
                        {line.variantTitle && (
                          <span className="text-body-small text-muted-foreground">
                            {line.variantTitle}
                          </span>
                        )}
                        <span
                          className={
                            lineShort
                              ? 'text-body-small text-destructive'
                              : 'text-body-small text-success'
                          }
                        >
                          {onHand === null
                            ? t('fulfill.notCounted')
                            : lineShort
                              ? t('fulfill.short')
                              : t('fulfill.onHand', { count: onHand })}
                        </span>
                      </div>
                      <LineUnitsField
                        label={t('fulfill.quantityLabel', { title: line.productTitle })}
                        value={units[line.id] ?? 0}
                        max={left[line.id] ?? 0}
                        onChange={(next) => {
                          setUnits((current) => ({ ...current, [line.id]: next }));
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('fulfill.tracking')} description={t('fulfill.trackingBody')} />
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <FormField label={t('fulfill.carrier')}>
                <Input
                  value={carrier}
                  maxLength={MAX_TRACKING}
                  onChange={(event) => {
                    setCarrier(event.target.value);
                  }}
                />
              </FormField>
              <FormField label={t('fulfill.trackingNumber')}>
                <Input
                  dir="ltr"
                  value={trackingNumber}
                  maxLength={MAX_TRACKING}
                  onChange={(event) => {
                    setTrackingNumber(event.target.value);
                  }}
                />
              </FormField>
            </CardContent>
          </Card>
        </div>
        <div className="grid gap-4">
          <Card>
            <CardHeader title={t('fulfill.shipTo')} />
            <CardContent className="text-body-default">
              <OrderAddressBlock address={order.shippingAddress} />
              <p className="mt-2" dir="ltr">
                {order.phone}
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader title={t('fulfill.summary')} />
            <CardContent className="grid gap-4">
              <dl className="grid gap-2 text-body-default">
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t('fulfill.summaryItems')}</dt>
                  <dd className="tabular-nums">
                    {t('fulfill.summaryItemsValue', { count, total })}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{t('fulfill.summaryFrom')}</dt>
                  <dd>{place?.name ?? ''}</dd>
                </div>
              </dl>
              <Button
                disabled={Boolean(blocked) || !place || count === 0 || short || fulfil.isPending}
                onClick={() => {
                  fulfil.mutate();
                }}
              >
                <Icon name="truck" size={16} />
                {t('fulfill.submit')}
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
