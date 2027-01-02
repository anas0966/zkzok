/**
 * The store's customers (Figma 20; 220 on a phone; 144 without any; P4-08b): searched by name,
 * phone or email and sorted, each with where they live, their orders, what they spent, their
 * last order and whether they take marketing, and "Add customer". The metrics, segments,
 * import and AI of the design come later (the owner's decision).
 * @module admin
 */
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { formatDate, formatRegionName } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  EmptyState,
  Icon,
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
import { useState } from 'react';
import { buildProductQueryKey, LoadErrorAlert } from './catalog-shared.tsx';
import { fetchProductStore } from './catalog-reads.ts';
import { CustomerDialog, useCustomerMutation } from './customer-dialogs.tsx';
import {
  buildCustomerListQueryKey,
  requestStoreCustomers,
  submitNewCustomer,
  type CustomerListRecord,
  type CustomerListRow,
} from './customers-api.ts';
import { CUSTOMER_SORTS, readCustomerListSearch, type CustomerListSearch } from './search.ts';
import { FilterSelect } from './filter-select.tsx';
import { loadCustomersCatalog, loadOrdersCatalog, type CustomersCatalog } from './messages.ts';
import { ListSearchField, useSearchedText } from './list-search.tsx';
import { ListPageNav } from './orders-page.tsx';
import { readStoreIdParam } from './store-route.ts';

/**
 * Screen 20 with the orders' and customers' messages.
 *
 * @returns The page.
 */
export function CustomersPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadOrdersCatalog}>
      <I18nScope loadCatalog={loadCustomersCatalog}>
        <CustomersScreen />
      </I18nScope>
    </I18nScope>
  );
}

/**
 * A customer's initials, for their avatar.
 *
 * @param customer - Their names.
 * @param customer.firstName - The first name.
 * @param customer.lastName - The last name.
 * @returns One or two letters.
 */
export function formatCustomerInitials(customer: {
  readonly firstName: string;
  readonly lastName: string;
}): string {
  return [customer.firstName, customer.lastName]
    .map((name) => name.trim().charAt(0))
    .join('')
    .toUpperCase();
}

/**
 * A customer's avatar: their initials in a circle.
 *
 * @param props - The customer.
 * @param props.customer - Their names.
 * @returns The avatar.
 */
export function CustomerAvatar({
  customer,
}: {
  readonly customer: { readonly firstName: string; readonly lastName: string };
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-label-small"
    >
      {formatCustomerInitials(customer)}
    </span>
  );
}

/**
 * Where a customer lives: their default address's city and country.
 *
 * @param row - The customer.
 * @param locale - The language.
 * @returns The place, or `''`.
 */
function describeCustomerPlace(row: CustomerListRow, locale: 'ar' | 'en'): string {
  return [row.city, row.country ? formatRegionName(locale, row.country) : null]
    .filter(Boolean)
    .join(locale === 'ar' ? '، ' : ', ');
}

/**
 * The customers as a table (20).
 *
 * @param props - The page, the store and its currency.
 * @param props.list - The page.
 * @param props.storeId - The store.
 * @param props.currency - The store's currency.
 * @returns The table.
 */
function CustomersTable({
  list,
  storeId,
  currency,
}: {
  readonly list: CustomerListRecord;
  readonly storeId: string;
  readonly currency: StoreCurrency;
}): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('customers.column.customer')}</TableHead>
          <TableHead>{t('customers.column.location')}</TableHead>
          <TableHead className="text-end">{t('customers.column.orders')}</TableHead>
          <TableHead className="text-end">{t('customers.column.spent')}</TableHead>
          <TableHead>{t('customers.column.lastOrder')}</TableHead>
          <TableHead>{t('customers.column.marketing')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.items.map((row) => (
          <TableRow key={row.id}>
            <TableCell>
              <div className="flex items-center gap-3">
                <CustomerAvatar customer={row} />
                <div className="grid">
                  <Link
                    to="/s/$storeId/customers/$customerId"
                    params={{ storeId, customerId: row.id }}
                    className="font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {row.firstName} {row.lastName}
                  </Link>
                  <span className="text-body-small text-muted-foreground" dir="ltr">
                    {row.email ?? row.phone}
                  </span>
                </div>
              </div>
            </TableCell>
            <TableCell>{describeCustomerPlace(row, locale)}</TableCell>
            <TableCell className="text-end tabular-nums">{row.ordersCount}</TableCell>
            <TableCell className="text-end tabular-nums">
              {formatMinorAmount(locale, row.totalSpent, currency)}
            </TableCell>
            <TableCell className="whitespace-nowrap text-muted-foreground">
              {row.lastOrderAt
                ? formatDate(locale, new Date(row.lastOrderAt), { day: 'numeric', month: 'short' })
                : '—'}
            </TableCell>
            <TableCell>
              <Badge variant={row.marketingConsent ? 'success' : 'outline'}>
                {row.marketingConsent
                  ? t('customers.marketing.subscribed')
                  : t('customers.marketing.notSubscribed')}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * The customers as stacked rows on a phone (220).
 *
 * @param props - The page, the store and its currency.
 * @param props.list - The page.
 * @param props.storeId - The store.
 * @param props.currency - The store's currency.
 * @returns The rows.
 */
function CustomersStack({
  list,
  storeId,
  currency,
}: {
  readonly list: CustomerListRecord;
  readonly storeId: string;
  readonly currency: StoreCurrency;
}): React.JSX.Element {
  const { t, locale } = useI18n<CustomersCatalog>();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {list.items.map((row) => (
        <li key={row.id}>
          <Link
            to="/s/$storeId/customers/$customerId"
            params={{ storeId, customerId: row.id }}
            className="flex items-center gap-3 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CustomerAvatar customer={row} />
            <span className="grid flex-1 gap-0.5">
              <span className="text-label-default">
                {row.firstName} {row.lastName}
              </span>
              <span className="text-body-small text-muted-foreground">
                {[t('customers.ordersCount', { count: row.ordersCount }), row.city]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="grid justify-items-end text-body-small">
              <span className="text-label-default tabular-nums">
                {formatMinorAmount(locale, row.totalSpent, currency)}
              </span>
              <span className="text-muted-foreground">{t('customers.spentLabel')}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The customers list (20, 144, 220).
 *
 * @returns The page.
 */
function CustomersScreen(): React.JSX.Element {
  const { t } = useI18n<CustomersCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const search = readCustomerListSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  const [adding, setAdding] = useState(false);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const list = useQuery({
    queryKey: buildCustomerListQueryKey(storeId, search),
    queryFn: () => requestStoreCustomers(storeId, search),
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'customers'),
    'edit',
  );
  const save = useCustomerMutation(storeId, (customer) => {
    setAdding(false);
    void navigate({
      to: '/s/$storeId/customers/$customerId',
      params: { storeId, customerId: customer.id },
    });
  });
  const updateSearch = (change: Partial<Record<keyof CustomerListSearch, unknown>>): void => {
    void navigate({
      to: '/s/$storeId/customers',
      params: { storeId },
      search: readCustomerListSearch({ ...search, page: undefined, ...change }),
      replace: true,
    });
  };
  const [typed, setTyped] = useSearchedText(search.q, (q) => {
    updateSearch({ q });
  });

  const currency: StoreCurrency = store.data?.defaultCurrency ?? 'JOD';
  const addButton = canEdit ? (
    <Button
      onClick={() => {
        save.clearRefusal();
        setAdding(true);
      }}
    >
      <Icon name="plus" size={16} />
      {t('customers.add')}
    </Button>
  ) : null;
  const dialog = adding && (
    <CustomerDialog
      customer={null}
      pending={save.mutation.isPending}
      refusedField={save.refusedField}
      onClose={() => {
        setAdding(false);
      }}
      onSubmit={(input) => {
        save.mutation.mutate({
          run: () => submitNewCustomer(storeId, input),
          done: t('customer.toast.created'),
        });
      }}
    />
  );
  if (list.data?.storeTotal === 0) {
    // A store without customers (144).
    return (
      <section className="grid gap-6 p-4 md:p-6">
        <h1 className="text-heading-h3">{t('customers.title')}</h1>
        <EmptyState
          icon="users"
          title={t('customers.emptyTitle')}
          description={t('customers.emptyBody')}
          actions={addButton}
        />
        {dialog}
      </section>
    );
  }
  return (
    <section className="grid grid-cols-1 gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-heading-h3">{t('customers.title')}</h1>
          {list.data && (
            <p className="text-body-small text-muted-foreground">
              {t('customers.summary', { count: list.data.storeTotal })}
            </p>
          )}
        </div>
        {addButton}
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <ListSearchField
          label={t('customers.searchLabel')}
          placeholder={t('customers.searchPlaceholder')}
          value={typed}
          onChange={setTyped}
        />
        <FilterSelect
          label={t('customers.sortLabel')}
          value={search.sort ?? 'newest'}
          onChange={(value) => {
            updateSearch({ sort: value === 'newest' ? undefined : value });
          }}
          options={CUSTOMER_SORTS.map((sort) => [sort, t(`customers.sort.${sort}`)] as const)}
        />
      </div>
      {list.isError ? (
        <LoadErrorAlert title={t('customers.error.load')} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton className="h-60 w-full" />
      ) : list.data.items.length === 0 ? (
        <p className="text-body-default text-muted-foreground">{t('customers.noResults')}</p>
      ) : wide ? (
        <CustomersTable list={list.data} storeId={storeId} currency={currency} />
      ) : (
        <CustomersStack list={list.data} storeId={storeId} currency={currency} />
      )}
      {list.data && (
        <ListPageNav
          label={t('customers.pagination.label')}
          page={list.data.page}
          pages={Math.max(1, list.data.pageCount)}
          onPage={(page) => {
            updateSearch({ page });
          }}
        />
      )}
      {dialog}
    </section>
  );
}
