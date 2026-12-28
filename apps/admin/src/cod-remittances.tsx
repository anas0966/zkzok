/**
 * Screen 70's cash on delivery (P5-08): what the couriers collected and still hold, per
 * currency, and each cash-on-delivery shipment with whether the courier has paid it over (its
 * remittance batch and date). The couriers' apps report both; nothing here is typed by hand.
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@zkzok/ui';
import type { SalesCatalog } from './messages.ts';
import { formatOrderMoney } from './orders-page.tsx';
import {
  buildCodRemittancesQueryKey,
  requestCodRemittances,
  type CodRemittanceRecord,
} from './payouts-api.ts';

/** Dates as the payouts page writes them. */
const DAY_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };

/**
 * Reads the couriers' cash on delivery for the page.
 *
 * @param storeId - The store.
 * @returns The query.
 */
export function useCodRemittances(
  storeId: string,
): ReturnType<typeof useQuery<CodRemittanceRecord>> {
  return useQuery({
    queryKey: buildCodRemittancesQueryKey(storeId),
    queryFn: () => requestCodRemittances(storeId),
  });
}

/**
 * Describes the cash still with the couriers for the summary card ("JOD 52.000 · USD 10.00").
 *
 * @param locale - The admin's language.
 * @param remittances - The couriers' cash, if read.
 * @returns The figure, or `null` when nothing waits.
 */
export function describeCodWaiting(
  locale: Parameters<typeof formatOrderMoney>[0],
  remittances: CodRemittanceRecord | undefined,
): string | null {
  const waiting = remittances?.waiting.filter((row) => row.count > 0) ?? [];
  return waiting.length === 0
    ? null
    : waiting.map((row) => formatOrderMoney(locale, row.amount, row.currency)).join(' · ');
}

/**
 * The cash-on-delivery tab: each shipment, its order, courier and tracking number, the cash,
 * when it was delivered, and remitted (with the batch) or still with the courier.
 *
 * @param props - The store and its couriers' cash.
 * @param props.storeId - The store, for the orders' links.
 * @param props.remittances - The couriers' cash, if read.
 * @returns The panel.
 */
export function CodRemittancesPanel({
  storeId,
  remittances,
}: {
  readonly storeId: string;
  readonly remittances: CodRemittanceRecord | undefined;
}): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const shipments = remittances?.shipments ?? [];
  if (shipments.length === 0) {
    return <EmptyState icon="truck" title={t('sales.payouts.empty.cod')} />;
  }
  const formatDay = (value: string | null) =>
    value ? formatDate(locale, new Date(value), DAY_FORMAT) : '—';
  return (
    <Table label={t('sales.payouts.tab.cod')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('sales.payouts.column.order')}</TableHead>
          <TableHead>{t('sales.payouts.column.courier')}</TableHead>
          <TableHead>{t('sales.payouts.column.delivered')}</TableHead>
          <TableHead className="text-end">{t('sales.payouts.column.amount')}</TableHead>
          <TableHead>{t('sales.payouts.column.status')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {shipments.map((shipment) => (
          <TableRow key={shipment.fulfillmentId}>
            <TableCell>
              <Link
                to="/s/$storeId/orders/$orderId"
                params={{ storeId, orderId: shipment.orderId }}
                className="underline underline-offset-4"
              >
                {t('sales.payouts.orderNumber', { number: String(shipment.orderNumber) })}
              </Link>
            </TableCell>
            <TableCell dir="auto">
              {[shipment.carrier, shipment.trackingNumber].filter(Boolean).join(' · ') || '—'}
            </TableCell>
            <TableCell>{formatDay(shipment.deliveredAt)}</TableCell>
            <TableCell className="text-end tabular-nums">
              {formatOrderMoney(locale, shipment.amount, shipment.currency)}
            </TableCell>
            <TableCell>
              {shipment.remittedAt ? (
                <span className="grid gap-1">
                  <Badge variant="success" className="w-fit">
                    {t('sales.payouts.cod.remitted', { date: formatDay(shipment.remittedAt) })}
                  </Badge>
                  {shipment.remittanceBatch && (
                    <span className="text-body-small text-muted-foreground" dir="ltr">
                      {shipment.remittanceBatch}
                    </span>
                  )}
                </span>
              ) : (
                <Badge variant={shipment.deliveredAt ? 'warning' : 'secondary'}>
                  {t(
                    shipment.deliveredAt
                      ? 'sales.payouts.cod.withCourier'
                      : 'sales.payouts.cod.notDelivered',
                  )}
                </Badge>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
