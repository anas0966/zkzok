/**
 * The store's returns (Figma 59; P4-07c): a tab per status with its count, and each return's
 * number, order, customer, items, reason and date, with "Review" to its page (60). Returns are
 * created from a shipped order's page; the metrics, return rules and AI insights of the design
 * come later (the owner's decision).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { formatNumber } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Button,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@zkzok/ui';
import { LoadErrorAlert } from './catalog-shared.tsx';
import { loadOrdersCatalog, type OrdersCatalog } from './messages.ts';
import { ListPageNav, formatOrderTime } from './orders-page.tsx';
import { readStoreIdParam } from './store-route.ts';
import {
  buildStoreReturnsQueryKey,
  formatReturnNumber,
  requestStoreReturns,
} from './returns-api.ts';
import { RETURN_TABS, readReturnListSearch } from './search.ts';
import { SegmentedChoice } from './segmented-choice.tsx';

/**
 * Screen 59 with the orders' messages.
 *
 * @returns The page.
 */
export function ReturnsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <ReturnsScreen />
    </I18nScope>
  );
}

/**
 * The returns list (59).
 *
 * @returns The page.
 */
function ReturnsScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const search = readReturnListSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const status = search.status ?? 'requested';
  const page = search.page ?? 1;
  const list = useQuery({
    queryKey: buildStoreReturnsQueryKey(storeId, status, page),
    queryFn: () => requestStoreReturns(storeId, status, page),
  });
  const updateSearch = (change: Record<string, unknown>) => {
    void navigate({
      to: '/s/$storeId/orders/returns',
      params: { storeId },
      search: readReturnListSearch({ ...search, page: undefined, ...change }),
      replace: true,
    });
  };
  const counts = list.data?.counts;
  const none = counts !== undefined && Object.values(counts).every((count) => count === 0);
  const pages = list.data
    ? Math.max(1, Math.ceil((counts?.[status] ?? 0) / list.data.pageSize))
    : 1;
  return (
    <section className="grid grid-cols-1 gap-4 p-4 md:p-6">
      <header className="grid gap-1">
        <h1 className="text-heading-h3">{t('returns.title')}</h1>
        <p className="text-body-small text-muted-foreground">{t('returns.subtitle')}</p>
      </header>
      {none ? (
        <EmptyState icon="cart" title={t('returns.title')} description={t('returns.emptyAll')} />
      ) : (
        <>
          <div className="max-w-full overflow-x-auto">
            <SegmentedChoice
              label={t('returns.tabsLabel')}
              value={status}
              onChange={(next) => {
                updateSearch({ status: next === 'requested' ? undefined : next });
              }}
              options={RETURN_TABS.map((tab) => ({
                value: tab,
                label: counts
                  ? t('orders.tabCount', {
                      label: t(`returnStatus.${tab}`),
                      count: formatNumber(locale, counts[tab]),
                    })
                  : t(`returnStatus.${tab}`),
              }))}
            />
          </div>
          {list.error ? (
            <LoadErrorAlert title={t('returns.error.load')} onRetry={() => void list.refetch()} />
          ) : !list.data ? (
            <Skeleton className="h-40 w-full" />
          ) : list.data.items.length === 0 ? (
            <p className="text-body-default text-muted-foreground">{t('returns.empty')}</p>
          ) : (
            <div className="max-w-full overflow-x-auto rounded-md border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('returns.column.return')}</TableHead>
                    <TableHead>{t('returns.column.order')}</TableHead>
                    <TableHead>{t('returns.column.customer')}</TableHead>
                    <TableHead>{t('returns.column.items')}</TableHead>
                    <TableHead>{t('returns.column.reason')}</TableHead>
                    <TableHead>{t('returns.column.date')}</TableHead>
                    <TableHead>
                      <span className="sr-only">{t('returns.review')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.data.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-label-default">
                        {formatReturnNumber(item.number)}
                      </TableCell>
                      <TableCell>
                        <Link
                          to="/s/$storeId/orders/$orderId"
                          params={{ storeId, orderId: item.orderId }}
                          className="underline-offset-4 hover:underline"
                        >
                          {t('orders.number', { number: String(item.orderNumber) })}
                        </Link>
                      </TableCell>
                      <TableCell>{item.customerName}</TableCell>
                      <TableCell>
                        {item.items
                          .map((line) => `${line.title} × ${String(line.quantity)}`)
                          .join(locale === 'ar' ? '، ' : ', ')}
                      </TableCell>
                      <TableCell className="max-w-56 truncate">{item.reason}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatOrderTime(locale, item.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Button asChild variant="outline">
                          <Link
                            to="/s/$storeId/orders/returns/$returnId"
                            params={{ storeId, returnId: item.id }}
                            aria-label={`${t('returns.review')} ${formatReturnNumber(item.number)}`}
                          >
                            {t('returns.review')}
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {list.data && (
            <ListPageNav
              label={t('returns.pagination.label')}
              page={list.data.page}
              pages={pages}
              onPage={(next) => {
                updateSearch({ page: next });
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
