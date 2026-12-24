/**
 * The orders list (Figma 14, 215 on a phone; 141 loading, 142 empty; P4-06b): the tabs (all,
 * to confirm, unpaid, cancelled) with their counts, a search by number, name or phone, the
 * payment filter, the orders newest first as a table or stacked rows, and the pages. Saved
 * views, columns, export, bulk actions and creating an order come later (P4-06 decisions).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { formatDate, formatNumber, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
  IconButton,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useMediaQueryMatch,
  WIDE_SCREEN_QUERY,
} from '@zkzok/ui';
import { useEffect, useState } from 'react';
import { LoadErrorAlert } from './catalog-shared.tsx';
import { FilterSelect } from './filter-select.tsx';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import {
  ORDER_PAYMENT_METHODS,
  ORDER_TABS,
  buildOrderListQueryKey,
  readOrderListSearch,
  requestStoreOrders,
  type OrderListInput,
  type OrderListRecord,
  type OrderListRow,
  type OrderListSearch,
} from './orders-api.ts';
import { readStoreIdParam, useDebouncedValue } from './products-page.tsx';
import { SegmentedChoice } from './segmented-choice.tsx';

/** How long typing rests before the list searches. */
export const SEARCH_DELAY_MS = 300;

/** Orders a page lists. */
const ORDERS_PAGE_SIZE = 25;

/** The filter value that means "any". */
const ANY_PAYMENT = 'any';

/** The badge of each status. */
/** The badge of each fulfilment status (P4-07). */
export const FULFILLMENT_STATUS_VARIANTS = {
  unfulfilled: 'outline',
  partial: 'warning',
  fulfilled: 'success',
} as const;

export const ORDER_STATUS_VARIANTS = {
  unconfirmed: 'warning',
  awaiting_payment: 'warning',
  confirmed: 'success',
  cancelled: 'secondary',
} as const;

/** The badge of each payment status. */
export const PAYMENT_STATUS_VARIANTS = {
  pending: 'outline',
  paid: 'success',
  partially_refunded: 'outline',
  refunded: 'outline',
} as const;

/**
 * Formats an order's amount in its currency.
 *
 * @param locale - The admin's language.
 * @param amount - In minor units.
 * @param currency - The order's currency, as the API gives it.
 * @returns The amount ("JOD 49.000").
 */
export function formatOrderMoney(
  locale: SupportedLocale,
  amount: number,
  currency: string,
): string {
  return formatMinorAmount(locale, amount, currency as StoreCurrency);
}

/**
 * Formats when an order was placed, in the admin's language: day, month and time.
 *
 * @param locale - The admin's language.
 * @param value - The time (ISO text or date).
 * @returns The text.
 */
export function formatOrderTime(locale: SupportedLocale, value: string | Date): string {
  return formatDate(locale, new Date(value), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * An order's payment and status badges.
 *
 * @param props - The order.
 * @param props.order - Its payment status and status.
 * @returns The badges.
 */
export function OrderBadges({
  order,
}: {
  readonly order: Pick<OrderListRow, 'paymentStatus' | 'status' | 'fulfillmentStatus'>;
}): React.JSX.Element {
  const { t } = useI18n<OrdersCatalog>();
  return (
    <span className="inline-flex flex-wrap gap-1">
      {order.status !== 'cancelled' && (
        <Badge variant={PAYMENT_STATUS_VARIANTS[order.paymentStatus]}>
          {t(`orders.payment.${order.paymentStatus}`)}
        </Badge>
      )}
      <Badge variant={ORDER_STATUS_VARIANTS[order.status]}>
        {t(`orders.status.${order.status}`)}
      </Badge>
      {order.status === 'confirmed' && (
        <Badge variant={FULFILLMENT_STATUS_VARIANTS[order.fulfillmentStatus]}>
          {t(`orders.fulfillment.${order.fulfillmentStatus}`)}
        </Badge>
      )}
    </span>
  );
}

/**
 * The text typed in a list's search box (orders 14, customers 20): once typing rests, a
 * change is handed on (to the address's search).
 *
 * @param current - The search the list shows now.
 * @param onSettled - Takes the settled text (`undefined` when empty).
 * @returns The typed text and its setter.
 */
export function useSearchedText(
  current: string | undefined,
  onSettled: (text: string | undefined) => void,
): [string, (text: string) => void] {
  const [typed, setTyped] = useState(current ?? '');
  const settled = useDebouncedValue(typed, SEARCH_DELAY_MS);
  useEffect(() => {
    if (settled !== (current ?? '')) onSettled(settled || undefined);
    // Only a settled change of the typed text searches.
  }, [settled]);
  return [typed, setTyped];
}

/**
 * A list's search box (orders 14, customers 20): a search field with its icon.
 *
 * @param props - The field's name, placeholder, value and change handler.
 * @param props.label - Names the field.
 * @param props.placeholder - What it searches.
 * @param props.value - The typed text.
 * @param props.onChange - Takes the new text.
 * @returns The field.
 */
export function ListSearchField({
  label,
  placeholder,
  value,
  onChange,
}: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}): React.JSX.Element {
  return (
    <div className="relative min-w-56 flex-1 md:max-w-80">
      <Icon
        name="search"
        size={16}
        className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        className="ps-9"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}

/**
 * The pages of a list (orders 14, returns 59): "Page N of M" with previous and next, shown
 * when there is more than one page.
 *
 * @param props - The navigation's name, the page, how many there are, and the change.
 * @param props.label - Names the navigation.
 * @param props.page - The page shown.
 * @param props.pages - How many pages there are.
 * @param props.onPage - Shows another page.
 * @returns The navigation, or nothing for one page.
 */
export function ListPageNav({
  label,
  page,
  pages,
  onPage,
}: {
  readonly label: string;
  readonly page: number;
  readonly pages: number;
  readonly onPage: (page: number) => void;
}): React.JSX.Element | null {
  const { t } = useI18n<OrdersCatalog>();
  if (pages <= 1) return null;
  return (
    <nav
      aria-label={label}
      className="flex items-center justify-end gap-3 text-body-small text-muted-foreground"
    >
      <span>{t('orders.pagination.page', { page, pages })}</span>
      <IconButton
        icon="left"
        variant="outline"
        label={t('orders.pagination.previous')}
        disabled={page <= 1}
        onClick={() => {
          onPage(page - 1);
        }}
      />
      <IconButton
        icon="right"
        variant="outline"
        label={t('orders.pagination.next')}
        disabled={page >= pages}
        onClick={() => {
          onPage(page + 1);
        }}
      />
    </nav>
  );
}

/**
 * Screen 14 with the orders' messages.
 *
 * @returns The page.
 */
export function OrdersPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <OrdersScreen />
    </I18nScope>
  );
}

/**
 * The rows while the list loads (141): the table's shape.
 *
 * @returns The skeleton.
 */
function OrdersLoading(): React.JSX.Element {
  return (
    <div aria-busy="true" className="grid gap-2">
      {Array.from({ length: 8 }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}

/**
 * The orders as a table (14).
 *
 * @param props - The page and the store.
 * @param props.list - The page.
 * @param props.storeId - The store.
 * @returns The table.
 */
function OrdersTable({
  list,
  storeId,
}: {
  readonly list: OrderListRecord;
  readonly storeId: string;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('orders.column.order')}</TableHead>
          <TableHead>{t('orders.column.date')}</TableHead>
          <TableHead>{t('orders.column.customer')}</TableHead>
          <TableHead className="text-end">{t('orders.column.total')}</TableHead>
          <TableHead>{t('orders.column.method')}</TableHead>
          <TableHead>{t('orders.column.status')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.items.map((order) => (
          <TableRow key={order.id}>
            <TableCell>
              <Link
                to="/s/$storeId/orders/$orderId"
                params={{ storeId, orderId: order.id }}
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                {t('orders.number', { number: String(order.number) })}
              </Link>
            </TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              {formatOrderTime(locale, order.createdAt)}
            </TableCell>
            <TableCell>{order.customerName}</TableCell>
            <TableCell className="text-end tabular-nums">
              {formatOrderMoney(locale, order.total, order.currency)}
            </TableCell>
            <TableCell>{t(`orders.method.${order.paymentMethod}`)}</TableCell>
            <TableCell>
              <OrderBadges order={order} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * The orders as stacked rows on a phone (215).
 *
 * @param props - The page and the store.
 * @param props.list - The page.
 * @param props.storeId - The store.
 * @returns The rows.
 */
function OrdersStack({
  list,
  storeId,
}: {
  readonly list: OrderListRecord;
  readonly storeId: string;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {list.items.map((order) => (
        <li key={order.id}>
          <Link
            to="/s/$storeId/orders/$orderId"
            params={{ storeId, orderId: order.id }}
            className="grid gap-1 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">
                {t('orders.number', { number: String(order.number) })} · {order.customerName}
              </span>
              <span className="tabular-nums">
                {formatOrderMoney(locale, order.total, order.currency)}
              </span>
            </span>
            <span className="flex flex-wrap items-center justify-between gap-2 text-body-small text-muted-foreground">
              <span>
                {formatOrderTime(locale, order.createdAt)} ·{' '}
                {t(`orders.method.${order.paymentMethod}`)}
              </span>
              <OrderBadges order={order} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The orders page (14, 141, 142, 215).
 *
 * @returns The page.
 */
function OrdersScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  // The router imports this page, so its route types would be circular here; read and check.
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const search = readOrderListSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const input: OrderListInput = {
    tab: search.tab ?? 'all',
    ...(search.q ? { search: search.q } : {}),
    ...(search.payment ? { paymentMethod: search.payment } : {}),
    page: search.page ?? 1,
    pageSize: ORDERS_PAGE_SIZE,
  };
  const list = useQuery({
    queryKey: buildOrderListQueryKey(storeId, input),
    queryFn: () => requestStoreOrders(storeId, input),
  });

  /**
   * Changes the address's list parameters, back to the first page unless one is given.
   *
   * @param change - The parameters to change; `undefined` removes one.
   */
  const updateSearch = (change: Partial<Record<keyof OrderListSearch, unknown>>): void => {
    void navigate({
      to: '/s/$storeId/orders',
      params: { storeId },
      search: readOrderListSearch({ ...search, page: undefined, ...change }),
      replace: true,
    });
  };

  const [typed, setTyped] = useSearchedText(search.q, (q) => {
    updateSearch({ q });
  });

  const filtered = Boolean(search.tab ?? search.q ?? search.payment);
  const storeEmpty = list.data?.counts.all === 0 && !filtered;
  if (storeEmpty) {
    // A store without orders (142): what will show here.
    return (
      <section className="grid gap-6 p-4 md:p-6">
        <h1 className="text-heading-h3">{t('orders.title')}</h1>
        <EmptyState
          icon="cart"
          title={t('admin.orders.emptyTitle')}
          description={t('admin.orders.emptyBody')}
          actions={
            // Shoppers may have left checkouts before the first order (P4-10b).
            <Button asChild variant="outline">
              <Link to="/s/$storeId/orders/abandoned" params={{ storeId }}>
                {t('orders.abandonedLink')}
              </Link>
            </Button>
          }
        />
      </section>
    );
  }
  const pages = Math.max(1, list.data?.pageCount ?? 1);
  return (
    <section className="grid gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('orders.title')}</h1>
          {list.data && (
            <p className="text-body-small text-muted-foreground">
              {t('orders.summary', { count: list.data.counts.all })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="/s/$storeId/orders/abandoned" params={{ storeId }}>
              {t('orders.abandonedLink')}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/s/$storeId/orders/returns" params={{ storeId }}>
              {t('orders.returnsLink')}
            </Link>
          </Button>
        </div>
      </header>
      <div className="max-w-full overflow-x-auto">
        <SegmentedChoice
          label={t('orders.tabsLabel')}
          value={search.tab ?? 'all'}
          onChange={(tab) => {
            updateSearch({ tab: tab === 'all' ? undefined : tab });
          }}
          options={ORDER_TABS.map((tab) => ({
            value: tab,
            label: list.data
              ? t('orders.tabCount', {
                  label: t(`orders.tab.${tab}`),
                  count: formatNumber(locale, list.data.counts[tab]),
                })
              : t(`orders.tab.${tab}`),
          }))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ListSearchField
          label={t('orders.searchLabel')}
          placeholder={t('orders.searchPlaceholder')}
          value={typed}
          onChange={setTyped}
        />
        <FilterSelect
          label={t('orders.filter.payment')}
          value={search.payment ?? ANY_PAYMENT}
          onChange={(value) => {
            updateSearch({ payment: value === ANY_PAYMENT ? undefined : value });
          }}
          options={[
            [ANY_PAYMENT, t('orders.filter.anyPayment')],
            ...ORDER_PAYMENT_METHODS.map(
              (method) => [method, t(`orders.method.${method}`)] as const,
            ),
          ]}
        />
      </div>
      {list.isError ? (
        <LoadErrorAlert
          title={t('orders.error.load')}
          onRetry={() => {
            void list.refetch();
          }}
        />
      ) : !list.data ? (
        <OrdersLoading />
      ) : list.data.items.length === 0 ? (
        <p className="rounded-lg border border-border p-6 text-center text-muted-foreground">
          {t('orders.noResults')}
        </p>
      ) : wide === false ? (
        <OrdersStack list={list.data} storeId={storeId} />
      ) : (
        <OrdersTable list={list.data} storeId={storeId} />
      )}
      {list.data && (
        <ListPageNav
          label={t('orders.pagination.label')}
          page={list.data.page}
          pages={pages}
          onPage={(page) => {
            updateSearch({ page });
          }}
        />
      )}
    </section>
  );
}
