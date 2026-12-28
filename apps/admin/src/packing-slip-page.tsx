/**
 * The packing slip (screen 57's "Print packing slip", P5-08): what goes in the box, printed
 * full screen without the admin around it: the store, the order number and date, where it goes,
 * and each line's units still to ship, without prices (the box's contents, not an invoice).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import { Button, Icon } from '@zkzok/ui';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import { readOrderIdParam } from './order-page.tsx';
import { OrderAddressBlock, OrderLoadState } from './order-parts.tsx';
import { buildStoreOrderQueryKey, requestStoreOrder, type StoreOrderRecord } from './orders-api.ts';
import { formatOrderTime } from './orders-page.tsx';
import { MY_STORES_QUERY } from './session.ts';
import { readStoreIdParam } from './store-route.ts';

/**
 * The packing slip with the orders' messages.
 *
 * @returns The page.
 */
export function PackingSlipPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <PackingSlipScreen />
    </I18nScope>
  );
}

/**
 * The lines a slip lists: those with units still to ship, or every line once all have shipped
 * (a slip printed again for a shipment already sent).
 *
 * @param order - The order.
 * @returns Each line with the units the slip shows.
 */
export function listPackingSlipLines(
  order: Pick<StoreOrderRecord, 'lines'>,
): { readonly line: StoreOrderRecord['lines'][number]; readonly quantity: number }[] {
  const left = order.lines
    .map((line) => ({ line, quantity: line.quantity - line.fulfilledQuantity }))
    .filter((entry) => entry.quantity > 0);
  return left.length > 0 ? left : order.lines.map((line) => ({ line, quantity: line.quantity }));
}

/**
 * The slip: read the order, then lay it out for paper.
 *
 * @returns The page.
 */
function PackingSlipScreen(): React.JSX.Element {
  const params = useParams({ strict: false }) as unknown;
  const storeId = readStoreIdParam(params);
  const orderId = readOrderIdParam(params);
  const { t, locale } = useI18n<OrdersCatalog>();
  const stores = useQuery(MY_STORES_QUERY);
  const order = useQuery({
    queryKey: buildStoreOrderQueryKey(storeId, orderId),
    queryFn: () => requestStoreOrder(storeId, orderId),
  });
  if (!order.data) return <OrderLoadState error={order.error} cards={1} />;
  const store = stores.data?.find((candidate) => candidate.id === storeId);
  const slip = order.data;
  return (
    <main className="mx-auto grid max-w-3xl gap-6 bg-background p-6 text-foreground">
      <div className="flex justify-end print:hidden">
        <Button
          onClick={() => {
            window.print();
          }}
        >
          <Icon name="file" size={16} />
          {t('slip.print')}
        </Button>
      </div>
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('slip.title')}</h1>
          <p className="text-body-default">{store?.name ?? ''}</p>
        </div>
        <dl className="grid gap-1 text-body-default">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t('slip.order')}</dt>
            <dd>{t('orders.number', { number: String(slip.number) })}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t('slip.date')}</dt>
            <dd>{formatOrderTime(locale, slip.createdAt)}</dd>
          </div>
        </dl>
      </header>
      <section className="grid gap-2">
        <h2 className="text-label-default">{t('slip.shipTo')}</h2>
        <div className="text-body-default">
          <OrderAddressBlock address={slip.shippingAddress} />
          <p className="mt-1" dir="ltr">
            {slip.phone}
          </p>
        </div>
        <p className="text-body-small text-muted-foreground">
          {t('slip.method', { rate: slip.shippingRate.name })}
        </p>
      </section>
      <table className="w-full text-body-default">
        <thead>
          <tr className="border-b border-border text-start">
            <th className="py-2 text-start">{t('slip.item')}</th>
            <th className="w-24 py-2 text-end">{t('slip.quantity')}</th>
          </tr>
        </thead>
        <tbody>
          {listPackingSlipLines(slip).map(({ line, quantity }) => (
            <tr key={line.id} className="border-b border-border">
              <td className="py-2">
                <span className="block">{line.productTitle}</span>
                {line.variantTitle && (
                  <span className="block text-body-small text-muted-foreground">
                    {line.variantTitle}
                  </span>
                )}
              </td>
              <td className="py-2 text-end tabular-nums">{quantity}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-body-small text-muted-foreground">{t('slip.thanks')}</p>
    </main>
  );
}
