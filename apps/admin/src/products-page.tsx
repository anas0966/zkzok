/**
 * The products list (Figma 15, 143, and 217 on phones): status tabs with counts, search by
 * title or SKU, vendor and type filters, a table or grid with each product's cover, status,
 * price and SKU, bulk status changes and deletion, and pages. Everything the list shows is
 * in the address, so a filtered list can be shared.
 * @module admin
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatNumber, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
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
  mergeClassNames,
  useMediaQueryMatch,
  useToast,
  WIDE_SCREEN_QUERY,
} from '@zkzok/ui';
import { useEffect, useState } from 'react';
import {
  LoadErrorAlert,
  buildProductQueryKey,
  useCatalogStoreAccess,
  useRowSelection,
} from './catalog-shared.tsx';
import { buildProductListQuery } from './catalog-reads.ts';
import { CatalogNav } from './catalog-nav.tsx';
import { FilterSelect } from './filter-select.tsx';
import type { ProductCatalog } from './messages.ts';
import { ProductMessages } from './product-messages.tsx';
import { formatMinorRange } from '@zkzok/core/stores/money';
import {
  updateProductsStatus,
  fetchCatalogFacets,
  deleteStoreProducts,
  type ProductListPage,
  type ProductListRow,
  type ProductStatus,
} from './products-api.ts';
import {
  buildInventoryQueryKey,
  fetchProductStockList,
  type ProductStockRecord,
} from './stock-api.ts';
import {
  PRODUCT_PAGE_SIZES,
  PRODUCT_TABS,
  readProductListSearch,
  type ProductListSearch,
  type ProductTab,
} from './search.ts';

/** The admin translator. */
type Translate = ReturnType<typeof useI18n<ProductCatalog>>['t'];

/** The filter value meaning "any" (a select item cannot be empty; no vendor is named this). */
const ANY_VALUE = '\u0000';

/** How long typing pauses before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 300;

/** The badge of each status. */
const STATUS_BADGES = {
  active: 'success',
  draft: 'outline',
  archived: 'secondary',
} as const satisfies Record<ProductStatus, 'success' | 'outline' | 'secondary'>;

/**
 * Reads the store id from the route's parameters.
 *
 * @param params - The route's parameters.
 * @returns The store id (empty when missing, which the API reads as "not found").
 */
export function readStoreIdParam(params: unknown): string {
  const value = (params as Record<string, unknown> | null)?.['storeId'];
  return typeof value === 'string' ? value : '';
}

/**
 * Reads a product's status label, saying "Scheduled" for an active product whose publishing
 * time is still ahead.
 *
 * @param t - The admin translator.
 * @param row - The product's status and publishing time.
 * @returns The label and badge variant.
 */
export function describeProductStatus(
  t: Translate,
  row: { readonly status: ProductStatus; readonly publishAt: string | null },
): { label: string; variant: 'success' | 'outline' | 'secondary' | 'info' } {
  if (row.status === 'active' && row.publishAt && new Date(row.publishAt) > new Date()) {
    return { label: t('admin.products.status.scheduled'), variant: 'info' };
  }
  return { label: t(`admin.products.status.${row.status}`), variant: STATUS_BADGES[row.status] };
}

/**
 * Keeps a typed value until typing pauses, so each keystroke does not query the server.
 *
 * @param value - The value as typed.
 * @param delay - The pause, in milliseconds.
 * @returns The value after the pause.
 */
export function useDebouncedValue(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);
  return settled;
}

/** Props of the list's views. */
interface ProductViewProps {
  readonly storeId: string;
  readonly rows: readonly ProductListRow[];
  readonly currency: StoreCurrency | null;
  readonly locale: SupportedLocale;
  readonly selected: ReadonlySet<string>;
  readonly canEdit: boolean;
  /** Each product's stock, by id (filled once loaded). */
  readonly stock: ReadonlyMap<string, ProductStockRecord>;
  readonly onToggle: (id: string) => void;
  readonly onToggleAll: () => void;
}

/**
 * A product's cover image, or the image placeholder (as in Figma).
 *
 * @param props - The row and the size class.
 * @returns The thumbnail.
 */
function ProductThumbnail({
  row,
  className,
}: {
  readonly row: ProductListRow;
  readonly className: string;
}): React.JSX.Element {
  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground ${className}`}
    >
      {row.cover ? (
        <img
          crossOrigin="anonymous"
          src={row.cover.url}
          alt={row.cover.alt}
          className="size-full object-cover"
          loading="lazy"
        />
      ) : (
        <Icon name="image" size={16} />
      )}
    </span>
  );
}

/**
 * The price cell's text: the price or range in the store currency.
 *
 * @param locale - The admin's language.
 * @param row - The product.
 * @param currency - The store currency, if set.
 * @returns The text.
 */
function formatRowPrice(
  locale: SupportedLocale,
  row: ProductListRow,
  currency: StoreCurrency | null,
): string {
  return currency ? formatMinorRange(locale, row.minPriceMinor, row.maxPriceMinor, currency) : '—';
}

/**
 * The inventory cell's text (screen 15): "412 in stock · 3 locations", "3 in stock · low",
 * "Not tracked", or a dash while stock is loading.
 *
 * @param t - The admin translator.
 * @param locale - The admin's language.
 * @param stock - The product's stock, if loaded.
 * @returns The main text, the detail after it, and whether it is a warning.
 */
export function formatStockSummary(
  t: Translate,
  locale: SupportedLocale,
  stock: ProductStockRecord | undefined,
): { readonly text: string; readonly detail: string | null; readonly warning: boolean } {
  if (!stock) return { text: '—', detail: null, warning: false };
  if (!stock.tracked)
    return { text: t('admin.products.stock.untracked'), detail: null, warning: false };
  const text = t('admin.products.stock.inStock', { count: formatNumber(locale, stock.available) });
  if (stock.status === 'low') return { text, detail: t('admin.products.stock.low'), warning: true };
  if (stock.locationCount === 0) return { text, detail: null, warning: false };
  return {
    text,
    detail: t('admin.products.stock.locations', { count: stock.locationCount }),
    warning: false,
  };
}

/**
 * The inventory cell: the stock, then its detail (red when low).
 *
 * @param props - The summary.
 * @param props.summary - From {@link formatStockSummary}.
 * @returns The cell's content.
 */
function ProductStockCell({
  summary,
}: {
  readonly summary: ReturnType<typeof formatStockSummary>;
}): React.JSX.Element {
  return (
    <span className={summary.warning ? 'text-destructive' : undefined}>
      <span className="tabular-nums">{summary.text}</span>
      {summary.detail && (
        <span className={summary.warning ? undefined : 'text-muted-foreground'}>
          {' · '}
          {summary.detail}
        </span>
      )}
    </span>
  );
}

/**
 * The table view (screen 15).
 *
 * @param props - Rows, currency, selection and permissions.
 * @returns The table.
 */
function ProductTable({
  storeId,
  rows,
  currency,
  locale,
  selected,
  canEdit,
  stock,
  onToggle,
  onToggleAll,
}: ProductViewProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  return (
    <Table label={t('admin.products.title')}>
      <TableHeader>
        <TableRow>
          {canEdit && (
            <TableHead className="w-10">
              <Checkbox
                aria-label={t('admin.products.selectAll')}
                checked={allSelected ? true : selected.size > 0 ? 'indeterminate' : false}
                onCheckedChange={onToggleAll}
              />
            </TableHead>
          )}
          <TableHead>{t('admin.products.column.product')}</TableHead>
          <TableHead>{t('admin.products.column.status')}</TableHead>
          <TableHead className="text-end">{t('admin.products.column.price')}</TableHead>
          <TableHead>{t('admin.products.column.sku')}</TableHead>
          <TableHead>{t('admin.products.column.inventory')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const status = describeProductStatus(t, row);
          return (
            <TableRow key={row.id} data-state={selected.has(row.id) ? 'selected' : undefined}>
              {canEdit && (
                <TableCell>
                  <Checkbox
                    aria-label={t('admin.products.selectRow', { name: row.title })}
                    checked={selected.has(row.id)}
                    onCheckedChange={() => {
                      onToggle(row.id);
                    }}
                  />
                </TableCell>
              )}
              <TableCell>
                <Link
                  to="/s/$storeId/products/$productId"
                  params={{ storeId, productId: row.id }}
                  className="flex items-center gap-3 rounded-md text-body-default hover:underline"
                >
                  <ProductThumbnail row={row} className="size-10" />
                  <span>{row.title}</span>
                </Link>
              </TableCell>
              <TableCell>
                <Badge variant={status.variant}>{status.label}</Badge>
              </TableCell>
              <TableCell className="text-end tabular-nums">
                {formatRowPrice(locale, row, currency)}
              </TableCell>
              <TableCell className="text-body-small text-muted-foreground">
                <bdi>{row.sku ?? '—'}</bdi>
              </TableCell>
              <TableCell className="text-body-small">
                <ProductStockCell summary={formatStockSummary(t, locale, stock.get(row.id))} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * The grid view (screen 15 "Grid"), also the phone list (217) in one column.
 *
 * @param props - Rows, currency, selection and permissions.
 * @returns The cards.
 */
function ProductGrid({
  storeId,
  rows,
  currency,
  locale,
  selected,
  canEdit,
  stock,
  onToggle,
  compact,
}: ProductViewProps & { readonly compact: boolean }): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <ul
      className={
        compact
          ? 'flex flex-col divide-y divide-border rounded-lg border border-border'
          : 'grid grid-cols-2 gap-4 lg:grid-cols-4'
      }
    >
      {rows.map((row) => {
        const status = describeProductStatus(t, row);
        // Stock in every view (217 shows it at the end of each phone row).
        const summary = formatStockSummary(t, locale, stock.get(row.id));
        return (
          <li
            key={row.id}
            className={
              compact
                ? 'flex items-center gap-3 p-3'
                : 'relative flex flex-col gap-2 rounded-lg border border-border p-3'
            }
          >
            {canEdit && !compact && (
              <Checkbox
                className="absolute start-5 top-5 bg-background"
                aria-label={t('admin.products.selectRow', { name: row.title })}
                checked={selected.has(row.id)}
                onCheckedChange={() => {
                  onToggle(row.id);
                }}
              />
            )}
            <ProductThumbnail row={row} className={compact ? 'size-14' : 'aspect-square w-full'} />
            <Link
              to="/s/$storeId/products/$productId"
              params={{ storeId, productId: row.id }}
              className="flex min-w-0 flex-1 flex-col gap-1 after:absolute after:inset-0 [li:has(&)]:relative"
            >
              <span className="truncate text-label-default">{row.title}</span>
              <span className="text-body-small text-muted-foreground">
                {t('admin.products.variantCount', { count: row.variantCount })} ·{' '}
                <span className="tabular-nums">{formatRowPrice(locale, row, currency)}</span>
              </span>
              {!compact && (
                <span className="text-body-small">
                  <ProductStockCell summary={summary} />
                </span>
              )}
              {row.status !== 'active' || status.variant === 'info' ? (
                <Badge variant={status.variant} className="self-start">
                  {status.label}
                </Badge>
              ) : null}
            </Link>
            {compact && (
              <span className="shrink-0 text-end text-body-small text-muted-foreground">
                <ProductStockCell summary={summary} />
              </span>
            )}
            {compact && <Icon name="right" size={16} className="text-muted-foreground" />}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Loading rows, in the shape of the table.
 *
 * @returns The placeholder.
 */
function ProductListSkeleton(): React.JSX.Element {
  return (
    <div className="flex flex-col gap-3" aria-hidden="true">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center gap-3">
          <Skeleton className="size-10" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </div>
  );
}

/** Props of `ProductPagination`. */
interface ProductPaginationProps {
  readonly page: ProductListPage;
  readonly locale: SupportedLocale;
  readonly onPage: (page: number) => void;
  readonly onSize: (size: (typeof PRODUCT_PAGE_SIZES)[number]) => void;
}

/**
 * "Showing 1–25 of 1,284", rows per page, and previous/next (screen 15 footer).
 *
 * @param props - The page, language and change handlers.
 * @returns The footer.
 */
function ProductPagination({
  page,
  locale,
  onPage,
  onSize,
}: ProductPaginationProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const pages = Math.max(1, Math.ceil(page.total / page.pageSize));
  const from = page.total === 0 ? 0 : (page.page - 1) * page.pageSize + 1;
  const to = Math.min(page.total, page.page * page.pageSize);
  return (
    <nav
      aria-label={t('admin.products.pagination.label')}
      className="flex flex-wrap items-center justify-between gap-3 text-body-small text-muted-foreground"
    >
      <span>
        {t('admin.products.pagination.showing', {
          from: formatNumber(locale, from),
          to: formatNumber(locale, to),
          total: formatNumber(locale, page.total),
        })}
      </span>
      <div className="flex items-center gap-3">
        <FilterSelect
          label={t('admin.products.pagination.rowsPerPage')}
          value={String(page.pageSize)}
          onChange={(value) => {
            onSize(Number(value) as (typeof PRODUCT_PAGE_SIZES)[number]);
          }}
          options={PRODUCT_PAGE_SIZES.map((size) => [String(size), formatNumber(locale, size)])}
        />
        <span>{t('admin.products.pagination.page', { page: page.page, pages })}</span>
        <IconButton
          icon="left"
          variant="outline"
          label={t('admin.products.pagination.previous')}
          disabled={page.page <= 1}
          onClick={() => {
            onPage(page.page - 1);
          }}
        />
        <IconButton
          icon="right"
          variant="outline"
          label={t('admin.products.pagination.next')}
          disabled={page.page >= pages}
          onClick={() => {
            onPage(page.page + 1);
          }}
        />
      </div>
    </nav>
  );
}

/**
 * Screen 15 with the products section's messages.
 *
 * @returns The page.
 */
export function ProductsPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <ProductListPage />
    </ProductMessages>
  );
}

/**
 * The products page (screens 15, 143, 217).
 *
 * @returns The page.
 */
function ProductListPage(): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  // One layout for the screen; both (one hidden by CSS) only where it cannot be told.
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  // The router imports this page, so its route types would be circular here; read and check.
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const search = readProductListSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [typed, setTyped] = useState(search.q ?? '');
  const settled = useDebouncedValue(typed, SEARCH_DELAY_MS);
  const { selected, toggle, toggleAll, clear: clearSelection } = useRowSelection();
  const [confirmDelete, setConfirmDelete] = useState(false);

  /**
   * Shows the list for other parameters (replacing the address, so Back leaves the list).
   *
   * @param next - The parameters.
   */
  const navigateToSearch = (next: ProductListSearch): void => {
    void navigate({ to: '/s/$storeId/products', params: { storeId }, search: next, replace: true });
  };

  /**
   * Changes the address's list parameters (and returns to the first page unless a page is given).
   *
   * @param change - The parameters to change; `undefined` removes one.
   */
  const updateSearch = (change: Partial<Record<keyof ProductListSearch, unknown>>): void => {
    navigateToSearch(readProductListSearch({ ...search, page: undefined, ...change }));
    clearSelection();
  };

  useEffect(() => {
    if (settled !== (search.q ?? '')) updateSearch({ q: settled || undefined });
    // Only a settled change of the typed text searches.
  }, [settled]);

  const { canEdit } = useCatalogStoreAccess(storeId);
  const facets = useQuery({
    queryKey: buildProductQueryKey(storeId, 'facets'),
    queryFn: () => fetchCatalogFacets(storeId),
  });
  const list = useQuery({
    ...buildProductListQuery(storeId, search),
    placeholderData: keepPreviousData,
  });

  const currency = (list.data?.currency ?? null) as StoreCurrency | null;
  const rows = list.data?.items ?? [];
  const rowIds = rows.map((row) => row.id);
  const stock = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'product-stock', rowIds),
    queryFn: () => fetchProductStockList(storeId, rowIds),
    enabled: rowIds.length > 0,
  });
  const stockById = new Map((stock.data ?? []).map((entry) => [entry.productId, entry]));
  const filtered = Boolean(search.q ?? search.vendor ?? search.type);

  const refresh = () => queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId) });
  const changeStatus = useMutation({
    mutationFn: (status: ProductStatus) => updateProductsStatus(storeId, [...selected], status),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('admin.products.bulk.changed', { count }) });
      clearSelection();
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteStoreProducts(storeId, [...selected]),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('admin.products.bulk.deleted', { count }) });
      clearSelection();
      setConfirmDelete(false);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const viewProps: ProductViewProps = {
    storeId,
    rows,
    currency,
    locale,
    selected,
    canEdit,
    stock: stockById,
    onToggle: toggle,
    onToggleAll: () => {
      toggleAll(rows.map((row) => row.id));
    },
  };

  const vendorOptions: [string, string][] = [
    [ANY_VALUE, t('admin.products.filter.allVendors')],
    ...(facets.data?.vendors ?? []).map((vendor): [string, string] => [vendor, vendor]),
  ];
  const typeOptions: [string, string][] = [
    [ANY_VALUE, t('admin.products.filter.allTypes')],
    ...(facets.data?.productTypes ?? []).map((type): [string, string] => [type, type]),
  ];

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.products.title')}</h1>
          {list.data && (
            <p className="text-body-default text-muted-foreground">
              {filtered
                ? t('admin.products.summaryFiltered', {
                    results: list.data.total,
                    all: list.data.counts.all,
                  })
                : t('admin.products.summary', {
                    products: list.data.counts.all,
                    variants: list.data.variantTotal,
                  })}
            </p>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon="upload" asChild>
              <Link to="/s/$storeId/products/import" params={{ storeId }}>
                {t('admin.products.import')}
              </Link>
            </Button>
            <Button icon="plus" asChild>
              <Link to="/s/$storeId/products/new" params={{ storeId }}>
                {t('admin.products.add')}
              </Link>
            </Button>
          </div>
        )}
      </header>
      <CatalogNav storeId={storeId} current="products" />

      {/* Status filters: toggle buttons shaped like tabs (one list, not tab panels). */}
      <div
        role="group"
        aria-label={t('admin.products.tabsLabel')}
        className="inline-flex w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-0.5"
      >
        {PRODUCT_TABS.map((tab: ProductTab) => {
          const current = (search.tab ?? 'all') === tab;
          return (
            <button
              key={tab}
              type="button"
              aria-pressed={current}
              className={mergeClassNames(
                'inline-flex items-center justify-center rounded-sm px-3 py-1 text-label-default whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
                current && 'bg-background text-foreground shadow-xs',
              )}
              onClick={() => {
                updateSearch({ tab: tab === 'all' ? undefined : tab });
              }}
            >
              {t(`admin.products.tab.${tab}`)}
              {list.data && (
                <Badge variant="secondary" className="ms-2">
                  {formatNumber(locale, list.data.counts[tab])}
                </Badge>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 md:max-w-80">
          <Icon
            name="search"
            size={16}
            className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="ps-9"
            aria-label={t('admin.products.searchLabel')}
            placeholder={t('admin.products.searchPlaceholder')}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
        </div>
        <FilterSelect
          label={t('admin.products.filter.vendor')}
          value={search.vendor ?? ANY_VALUE}
          onChange={(value) => {
            updateSearch({ vendor: value === ANY_VALUE ? undefined : value });
          }}
          options={vendorOptions}
        />
        <FilterSelect
          label={t('admin.products.filter.type')}
          value={search.type ?? ANY_VALUE}
          onChange={(value) => {
            updateSearch({ type: value === ANY_VALUE ? undefined : value });
          }}
          options={typeOptions}
        />
        <div
          role="group"
          aria-label={t('admin.products.view.label')}
          className="ms-auto hidden rounded-md bg-muted p-1 md:flex"
        >
          {(['table', 'grid'] as const).map((view) => (
            <Button
              key={view}
              variant={(search.view ?? 'table') === view ? 'outline' : 'ghost'}
              aria-pressed={(search.view ?? 'table') === view}
              onClick={() => {
                navigateToSearch(readProductListSearch({ ...search, view }));
              }}
            >
              {t(`admin.products.view.${view}`)}
            </Button>
          ))}
        </div>
      </div>

      {canEdit && selected.size > 0 && (
        <div
          role="region"
          aria-label={t('admin.products.bulk.label')}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted p-2"
        >
          <span className="px-2 text-label-default">
            {t('admin.products.bulk.selected', { count: selected.size })}
          </span>
          {(['active', 'draft', 'archived'] as const).map((status) => (
            <Button
              key={status}
              variant="outline"
              disabled={changeStatus.isPending}
              onClick={() => {
                changeStatus.mutate(status);
              }}
            >
              {t(`admin.products.bulk.${status}`)}
            </Button>
          ))}
          <Button
            variant="destructive"
            icon="trash"
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            {t('admin.products.bulk.delete')}
          </Button>
        </div>
      )}

      {list.error ? (
        <LoadErrorAlert
          title={t('admin.products.error.load')}
          onRetry={() => {
            void list.refetch();
          }}
        />
      ) : !list.data ? (
        <ProductListSkeleton />
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-border py-16">
          {filtered || search.tab ? (
            <EmptyState
              icon="search"
              title={
                search.q
                  ? t('admin.products.noResults.titleQuery', { query: search.q })
                  : t('admin.products.noResults.title')
              }
              description={t('admin.products.noResults.body', { count: list.data.counts.all })}
              actions={
                <Button
                  variant="outline"
                  onClick={() => {
                    setTyped('');
                    navigateToSearch({});
                  }}
                >
                  {t('admin.products.noResults.clear')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon="tag"
              title={t('admin.products.empty.title')}
              description={t('admin.products.empty.body')}
              actions={
                canEdit ? (
                  <Button icon="plus" asChild>
                    <Link to="/s/$storeId/products/new" params={{ storeId }}>
                      {t('admin.products.add')}
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <>
          {wide !== true && (
            <div className="md:hidden">
              <ProductGrid {...viewProps} compact />
            </div>
          )}
          {wide !== false && (
            <div className="hidden md:block">
              {search.view === 'grid' ? (
                <ProductGrid {...viewProps} compact={false} />
              ) : (
                <ProductTable {...viewProps} />
              )}
            </div>
          )}
          <ProductPagination
            page={list.data}
            locale={locale}
            onPage={(page) => {
              navigateToSearch(readProductListSearch({ ...search, page }));
              clearSelection();
            }}
            onSize={(size) => {
              updateSearch({ size: size === 25 ? undefined : size });
            }}
          />
        </>
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          title={t('admin.products.delete.title', { count: selected.size })}
          description={t('admin.products.delete.body')}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setConfirmDelete(false);
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate();
                }}
              >
                {t('admin.products.delete.confirm', { count: selected.size })}
              </Button>
            </>
          }
        />
      </Dialog>
    </section>
  );
}
