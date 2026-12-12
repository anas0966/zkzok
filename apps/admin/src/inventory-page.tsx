/**
 * A store's inventory (Figma 16): its locations as cards with its units there, and the chosen
 * location's tracked variants with what is committed, incoming and available. Search by SKU or
 * product, filter by stock status or collection, show low stock only, adjust a quantity with a
 * reason (kept in the history), and read the location's history. Shared warehouses show only
 * this store's quantities.
 * @module admin
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ADJUSTMENT_REASONS, type AdjustmentReason } from '@zkzok/core/inventory/rules';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { formatDate, formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  EmptyState,
  FormField,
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
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { LoadErrorAlert, buildProductQueryKey, useCatalogStoreAccess } from './catalog-shared.tsx';
import { fetchCollectionList } from './collections-api.ts';
import { useCurrentAccount } from './current-account.ts';
import { FilterSelect } from './filter-select.tsx';
import { downloadCsvFile } from './csv.ts';
import { buildStockCsv, calculateAdjustmentDelta, formatVariantLabel } from './inventory-form.ts';
import { InventoryMessages, StockStatusBadge } from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';
import { readStoreIdParam, useDebouncedValue } from './products-page.tsx';
import {
  buildInventoryQueryKey,
  fetchAllStoreStock,
  fetchMovementList,
  fetchStockLocationList,
  fetchStoreStockPage,
  submitInventoryAdjustment,
  type StockLocationRecord,
  type StockRowRecord,
  type StoreStockFilter,
} from './stock-api.ts';

/** How many rows a page shows. */
const STOCK_PAGE_SIZE = 50;

/** How long typing pauses before the search runs, in milliseconds. */
const SEARCH_DELAY_MS = 300;

/** The filter value meaning "any" (a select item cannot be empty). */
const ANY_VALUE = '\u0000';

/** The statuses the filter offers (tracked variants only). */
const FILTER_STATUSES = ['in', 'low', 'out'] as const;

/**
 * One location card: name, this store's units, and whether other stores share it.
 *
 * @param props - The location, whether it is chosen, and how to choose it.
 * @returns The card.
 */
function StockLocationCard({
  card,
  selected,
  onSelect,
}: {
  readonly card: StockLocationRecord;
  readonly selected: boolean;
  readonly onSelect: () => void;
}): React.JSX.Element {
  const { t } = useI18n<InventoryCatalog>();
  const others = card.location.otherStoreIds.length;
  const units = t('admin.inventory.levels.units', { count: card.onHand });
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={mergeClassNames(
          'flex w-full items-center gap-3 rounded-xl border bg-card p-4 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring',
          selected ? 'border-2 border-foreground' : 'border-border',
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon name="warehouse" size={18} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <bdi className="truncate text-label-default">{card.location.name}</bdi>
          <span className="truncate text-body-small text-muted-foreground">
            {others > 0
              ? `${units} · ${t('admin.inventory.levels.sharedWith', { count: others })}`
              : card.location.shared
                ? `${units} · ${t('admin.inventory.levels.sharedOnly')}`
                : units}
          </span>
        </span>
        <Badge variant="outline">
          {card.location.shared
            ? t('admin.inventory.levels.shared')
            : t('admin.inventory.levels.own')}
        </Badge>
      </button>
    </li>
  );
}

/** Props of {@link AdjustStockDialog}. */
interface AdjustStockDialogProps {
  readonly storeId: string;
  readonly locationId: string;
  /** The row being adjusted, or `null` when closed. */
  readonly row: StockRowRecord | null;
  readonly onClose: () => void;
}

/**
 * The adjustment popover of screen 16: from → to, the difference, a reason and a note. It
 * saves the difference, so a change made meanwhile still counts.
 *
 * @param props - See {@link AdjustStockDialogProps}.
 * @returns The dialog.
 * @see calculateAdjustmentDelta - the difference saved.
 */
function AdjustStockDialog({
  storeId,
  locationId,
  row,
  onClose,
}: AdjustStockDialogProps): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState<AdjustmentReason>('correction');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const current = row?.available ?? 0;
  const result = calculateAdjustmentDelta(current, typed);
  const save = useMutation({
    mutationFn: (delta: number) =>
      submitInventoryAdjustment(storeId, {
        locationId,
        variantId: row?.variant.id ?? '',
        delta,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: async () => {
      showToast({ variant: 'success', title: t('admin.inventory.adjust.saved') });
      close();
      await queryClient.invalidateQueries({ queryKey: buildInventoryQueryKey(storeId) });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.inventory.adjust.error') });
    },
  });

  /** Closes the dialog and forgets what was typed. */
  function close(): void {
    setTyped('');
    setNote('');
    setReason('correction');
    setTried(false);
    onClose();
  }

  const name = row ? row.variant.optionValues.join(' / ') || row.variant.productTitle : '';
  const error =
    tried && 'error' in result ? t(`admin.inventory.adjust.${result.error}`) : undefined;
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        title={t('admin.inventory.adjust.title', { name })}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="adjust-stock" disabled={save.isPending}>
              {t('admin.inventory.adjust.save')}
            </Button>
          </>
        }
      >
        <form
          id="adjust-stock"
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setTried(true);
            if ('delta' in result) save.mutate(result.delta);
          }}
        >
          <div className="flex items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-body-small text-muted-foreground">
                {t('admin.inventory.adjust.current')}
              </span>
              <span className="text-heading-h5 tabular-nums">{formatNumber(locale, current)}</span>
            </div>
            <Icon name="right" size={16} className="mb-2 text-muted-foreground" />
            <FormField
              label={t('admin.inventory.adjust.newValue')}
              error={error}
              className="flex-1"
            >
              <Input
                inputMode="numeric"
                dir="ltr"
                autoFocus
                value={typed}
                onChange={(event) => {
                  setTyped(event.target.value);
                }}
              />
            </FormField>
            {'delta' in result && (
              <Badge variant={result.delta < 0 ? 'destructive' : 'success'} className="mb-2">
                <bdi>
                  {result.delta > 0 ? '+' : ''}
                  {formatNumber(locale, result.delta)}
                </bdi>
              </Badge>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{t('admin.inventory.adjust.reason')}</span>
            <FilterSelect
              className="w-full"
              label={t('admin.inventory.adjust.reason')}
              value={reason}
              options={ADJUSTMENT_REASONS.map((value): [string, string] => [
                value,
                t(`admin.inventory.reasons.${value}`),
              ])}
              onChange={(value) => {
                setReason(value as AdjustmentReason);
              }}
            />
          </div>
          <FormField label={t('admin.inventory.adjust.note')}>
            <Input
              value={note}
              maxLength={500}
              onChange={(event) => {
                setNote(event.target.value);
              }}
            />
          </FormField>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A location's latest history: when, which item, the change, the quantity after, and why.
 *
 * @param props - The store, the location, and whether the dialog is open.
 * @returns The dialog.
 */
function MovementsDialog({
  storeId,
  location,
  open,
  onOpenChange,
}: {
  readonly storeId: string;
  readonly location: StockLocationRecord['location'];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const movements = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'movements', location.locationId),
    queryFn: () => fetchMovementList(storeId, location.locationId),
    enabled: open,
  });
  const rows = movements.data ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('admin.inventory.history.title', { name: location.name })}
        closeLabel={t('common.close')}
        className="max-w-3xl"
      >
        {movements.error ? (
          <LoadErrorAlert
            title={t('admin.inventory.error.load')}
            onRetry={() => {
              void movements.refetch();
            }}
          />
        ) : !movements.data ? (
          <Skeleton className="h-40 w-full" />
        ) : rows.length === 0 ? (
          <p className="text-body-default text-muted-foreground">
            {t('admin.inventory.history.empty')}
          </p>
        ) : (
          <Table label={t('admin.inventory.history.title', { name: location.name })}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('admin.inventory.history.when')}</TableHead>
                <TableHead>{t('admin.inventory.history.item')}</TableHead>
                <TableHead className="text-end">{t('admin.inventory.history.change')}</TableHead>
                <TableHead className="text-end">{t('admin.inventory.history.after')}</TableHead>
                <TableHead>{t('admin.inventory.history.reason')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="text-body-small text-muted-foreground">
                    {formatDate(locale, new Date(row.occurredAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </TableCell>
                  <TableCell>
                    <bdi>
                      {row.variant
                        ? formatVariantLabel(row.variant)
                        : t('admin.inventory.history.deleted')}
                    </bdi>
                  </TableCell>
                  <TableCell
                    className={mergeClassNames(
                      'text-end tabular-nums',
                      row.delta < 0 ? 'text-destructive' : 'text-success',
                    )}
                  >
                    <bdi>
                      {row.delta > 0 ? '+' : ''}
                      {formatNumber(locale, row.delta)}
                    </bdi>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, row.onHandAfter)}
                  </TableCell>
                  <TableCell className="text-body-small">
                    {t(`admin.inventory.reasons.${row.reason}`)}
                    {row.note ? (
                      <span className="block text-muted-foreground">
                        <bdi>{row.note}</bdi>
                      </span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The rows of the chosen location, with the way to adjust each one.
 *
 * @param props - The rows, whether the person may adjust, and how to start.
 * @returns The table.
 */
function StockTable({
  rows,
  canEdit,
  onAdjust,
}: {
  readonly rows: readonly StockRowRecord[];
  readonly canEdit: boolean;
  readonly onAdjust: (row: StockRowRecord) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  return (
    <Table label={t('admin.inventory.levels.title')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('admin.inventory.levels.column.product')}</TableHead>
          <TableHead>{t('admin.inventory.levels.column.sku')}</TableHead>
          <TableHead className="text-end">{t('admin.inventory.levels.column.committed')}</TableHead>
          <TableHead className="text-end">{t('admin.inventory.levels.column.incoming')}</TableHead>
          <TableHead className="text-end">{t('admin.inventory.levels.column.available')}</TableHead>
          <TableHead>{t('admin.inventory.levels.column.status')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const name = formatVariantLabel(row.variant);
          return (
            <TableRow key={row.variant.id}>
              <TableCell>
                <span className="flex items-center gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <Icon name="image" size={16} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <bdi className="truncate text-body-default">{row.variant.productTitle}</bdi>
                    {row.variant.optionValues.length > 0 && (
                      <bdi className="truncate text-body-small text-muted-foreground">
                        {row.variant.optionValues.join(' / ')}
                      </bdi>
                    )}
                  </span>
                </span>
              </TableCell>
              <TableCell className="text-body-small">
                <bdi>{row.variant.sku ?? '—'}</bdi>
              </TableCell>
              <TableCell className="text-end tabular-nums">
                {formatNumber(locale, row.reserved)}
              </TableCell>
              <TableCell className="text-end tabular-nums">
                {row.incoming > 0 ? formatNumber(locale, row.incoming) : '—'}
              </TableCell>
              <TableCell className="text-end">
                {canEdit ? (
                  <button
                    type="button"
                    className="min-w-16 rounded-md border border-border px-3 py-1.5 text-end tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => {
                      onAdjust(row);
                    }}
                  >
                    {formatNumber(locale, row.available)}
                    <span className="sr-only">
                      {' '}
                      {t('admin.inventory.levels.adjustOf', { name })}
                    </span>
                  </button>
                ) : (
                  <span className="tabular-nums">{formatNumber(locale, row.available)}</span>
                )}
              </TableCell>
              <TableCell>
                <StockStatusBadge status={row.status} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * The inventory page of the current store.
 *
 * @returns The page.
 */
function StoreInventoryPage(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const { store, canEdit, canExport } = useCatalogStoreAccess(storeId);
  const { showToast } = useToast();
  const { account } = useCurrentAccount();
  const canSeeWarehouses = hasAccess(
    account?.permissions.find((row) => row.area === 'warehouses'),
    'view',
  );
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ANY_VALUE);
  const [collectionId, setCollectionId] = useState(ANY_VALUE);
  const [lowOnly, setLowOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [adjusting, setAdjusting] = useState<StockRowRecord | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const settledSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);

  const cards = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'stock-locations'),
    queryFn: () => fetchStockLocationList(storeId),
  });
  const collections = useQuery({
    queryKey: buildProductQueryKey(storeId, 'collections'),
    queryFn: () => fetchCollectionList(storeId),
  });
  const locations = cards.data ?? [];
  const chosen =
    locations.find((card) => card.location.locationId === chosenId) ?? locations[0] ?? null;
  const filter: StoreStockFilter = {
    locationId: chosen?.location.locationId ?? '',
    lowOnly,
    ...(settledSearch ? { search: settledSearch } : {}),
    ...(status === ANY_VALUE ? {} : { status: status as (typeof FILTER_STATUSES)[number] }),
    ...(collectionId === ANY_VALUE ? {} : { collectionId }),
  };
  const page = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'stock', filter, offset),
    queryFn: () => fetchStoreStockPage(storeId, filter, { offset, limit: STOCK_PAGE_SIZE }),
    enabled: chosen !== null,
    placeholderData: keepPreviousData,
  });

  /**
   * Changes a filter and goes back to the first page.
   *
   * @param apply - The change.
   */
  function applyFilterChange(apply: () => void): void {
    apply();
    setOffset(0);
  }

  // The export reads every row matching the filters shown, not only this page.
  const exportStock = useMutation({
    mutationFn: () => fetchAllStoreStock(storeId, filter),
    onSuccess: (rows) => {
      downloadCsvFile(
        t('admin.inventory.levels.exportName'),
        buildStockCsv(
          [
            t('admin.inventory.levels.column.product'),
            t('admin.inventory.levels.column.sku'),
            t('admin.inventory.stock.onHand'),
            t('admin.inventory.levels.column.committed'),
            t('admin.inventory.levels.column.incoming'),
            t('admin.inventory.levels.column.available'),
            t('admin.inventory.levels.column.status'),
          ],
          rows,
          (value) => t(`admin.inventory.levels.statuses.${value}`),
        ),
      );
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.inventory.levels.exportFailed') });
    },
  });

  const total = page.data?.total ?? 0;
  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.inventory.levels.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.inventory.levels.description', { store: store.data?.name ?? '' })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {chosen && (
            <Button
              variant="outline"
              icon="clock"
              onClick={() => {
                setShowHistory(true);
              }}
            >
              {t('admin.inventory.levels.history')}
            </Button>
          )}
          {chosen && canExport && (
            <Button
              variant="outline"
              icon="dl"
              disabled={exportStock.isPending}
              onClick={() => {
                exportStock.mutate();
              }}
            >
              {t('admin.inventory.levels.export')}
            </Button>
          )}
          {canSeeWarehouses && (
            <Button variant="outline" icon="truck" asChild>
              <Link to="/warehouses/transfers">{t('admin.inventory.levels.transfers')}</Link>
            </Button>
          )}
        </div>
      </header>

      {cards.error ? (
        <LoadErrorAlert
          title={t('admin.inventory.error.load')}
          onRetry={() => {
            void cards.refetch();
          }}
        />
      ) : !cards.data ? (
        <div className="grid gap-4 md:grid-cols-3" aria-busy="true">
          <span className="sr-only">{t('common.loading')}</span>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-16 w-full" />
          ))}
        </div>
      ) : locations.length === 0 ? (
        <div className="rounded-lg border border-border py-16">
          <EmptyState
            icon="warehouse"
            title={t('admin.inventory.levels.emptyTitle')}
            description={t('admin.inventory.levels.emptyBody')}
            actions={
              <Button variant="outline" asChild>
                <Link to="/s/$storeId/settings/locations" params={{ storeId }}>
                  {t('admin.inventory.levels.emptySettings')}
                </Link>
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <ul
            className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
            aria-label={t('admin.inventory.levels.locations')}
          >
            {locations.map((card) => (
              <StockLocationCard
                key={card.location.locationId}
                card={card}
                selected={card.location.locationId === chosen?.location.locationId}
                onSelect={() => {
                  applyFilterChange(() => {
                    setChosenId(card.location.locationId);
                  });
                }}
              />
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-60 flex-1 sm:max-w-72">
              <Icon
                name="search"
                size={16}
                className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                className="ps-9"
                aria-label={t('admin.inventory.levels.search')}
                placeholder={t('admin.inventory.levels.search')}
                value={search}
                maxLength={120}
                onChange={(event) => {
                  const value = event.target.value;
                  applyFilterChange(() => {
                    setSearch(value);
                  });
                }}
              />
            </div>
            <FilterSelect
              label={t('admin.inventory.levels.status')}
              value={status}
              options={[
                [ANY_VALUE, t('admin.inventory.levels.anyStatus')],
                ...FILTER_STATUSES.map((value): [string, string] => [
                  value,
                  t(`admin.inventory.levels.statuses.${value}`),
                ]),
              ]}
              onChange={(value) => {
                applyFilterChange(() => {
                  setStatus(value);
                });
              }}
            />
            <FilterSelect
              label={t('admin.inventory.levels.collection')}
              value={collectionId}
              options={[
                [ANY_VALUE, t('admin.inventory.levels.anyCollection')],
                ...(collections.data ?? []).map((row): [string, string] => [row.id, row.title]),
              ]}
              onChange={(value) => {
                applyFilterChange(() => {
                  setCollectionId(value);
                });
              }}
            />
            <Button
              variant={lowOnly ? 'default' : 'outline'}
              icon="alert"
              className="ms-auto"
              aria-pressed={lowOnly}
              onClick={() => {
                applyFilterChange(() => {
                  setLowOnly(!lowOnly);
                });
              }}
            >
              {t('admin.inventory.levels.lowOnly')}
            </Button>
          </div>

          {page.error ? (
            <LoadErrorAlert
              title={t('admin.inventory.error.load')}
              onRetry={() => {
                void page.refetch();
              }}
            />
          ) : !page.data ? (
            <Skeleton className="h-64 w-full" />
          ) : page.data.rows.length === 0 ? (
            <p className="rounded-lg border border-border py-12 text-center text-body-default text-muted-foreground">
              {t('admin.inventory.levels.noRows')}
            </p>
          ) : (
            <>
              <StockTable rows={page.data.rows} canEdit={canEdit} onAdjust={setAdjusting} />
              <nav
                className="flex flex-wrap items-center justify-between gap-3 text-body-small text-muted-foreground"
                aria-label={t('admin.inventory.levels.pagination')}
              >
                <span>
                  {t('admin.inventory.levels.showing', {
                    from: formatNumber(locale, offset + 1),
                    to: formatNumber(locale, Math.min(total, offset + STOCK_PAGE_SIZE)),
                    total: formatNumber(locale, total),
                  })}
                </span>
                <span className="flex gap-2">
                  <IconButton
                    icon="left"
                    variant="outline"
                    label={t('admin.inventory.levels.previous')}
                    disabled={offset === 0}
                    onClick={() => {
                      setOffset(Math.max(0, offset - STOCK_PAGE_SIZE));
                    }}
                  />
                  <IconButton
                    icon="right"
                    variant="outline"
                    label={t('admin.inventory.levels.next')}
                    disabled={offset + STOCK_PAGE_SIZE >= total}
                    onClick={() => {
                      setOffset(offset + STOCK_PAGE_SIZE);
                    }}
                  />
                </span>
              </nav>
            </>
          )}
        </>
      )}

      {chosen && (
        <>
          <AdjustStockDialog
            storeId={storeId}
            locationId={chosen.location.locationId}
            row={adjusting}
            onClose={() => {
              setAdjusting(null);
            }}
          />
          <MovementsDialog
            storeId={storeId}
            location={chosen.location}
            open={showHistory}
            onOpenChange={setShowHistory}
          />
        </>
      )}
    </section>
  );
}

/**
 * The inventory page (16), with its messages.
 *
 * @returns The page.
 */
export function InventoryPage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <StoreInventoryPage />
    </InventoryMessages>
  );
}
