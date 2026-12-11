/**
 * Shared warehouses (Figma 11): the account's locations as cards (units, SKUs, capacity,
 * linked stores), the chosen one's stock by store, and the ways to add a warehouse and move
 * stock. Totals count only the stores the person's role reaches.
 * @module admin
 */
import { buildInventoryQueryKey, fetchLocationStock } from './stock-api.ts';
import { formatVariantLabel } from './inventory-form.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Icon,
  Progress,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  mergeClassNames,
  readInitials,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { LoadErrorAlert } from './catalog-shared.tsx';
import {
  fetchLocationList,
  saveLocationRecord,
  type LocationInput,
  type LocationRecord,
} from './inventory-api.ts';
import {
  InventoryMessages,
  LocationDialog,
  LocationKindBadge,
  formatLocationPlace,
  useInventoryAccount,
} from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';

/**
 * One location card: name, place, type, SKUs, units, capacity and linked stores.
 *
 * @param props - The location, whether it is chosen, and how to choose it.
 * @returns The card.
 */
function LocationCard({
  location,
  selected,
  onSelect,
  readStoreName,
}: {
  readonly location: LocationRecord;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly readStoreName: (storeId: string) => string;
}): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  return (
    <li
      className={mergeClassNames(
        'flex flex-col gap-4 rounded-xl border bg-card p-5',
        selected ? 'border-foreground' : 'border-border',
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Icon name="warehouse" size={18} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <button
            type="button"
            className="truncate text-start text-label-default outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            aria-pressed={selected}
            aria-label={t('admin.inventory.warehouses.select', { name: location.name })}
            onClick={onSelect}
          >
            <bdi>{location.name}</bdi>
          </button>
          <span className="truncate text-body-small text-muted-foreground">
            {location.operatorName
              ? `${t('admin.inventory.runBy', { name: location.operatorName })} · ${formatLocationPlace(t, locale, location)}`
              : formatLocationPlace(t, locale, location)}
          </span>
        </div>
        {location.archived ? (
          <span className="text-body-small text-muted-foreground">
            {t('admin.inventory.card.archived')}
          </span>
        ) : (
          <LocationKindBadge kind={location.kind} />
        )}
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div>
          <dt className="text-body-small text-muted-foreground">
            {t('admin.inventory.card.skus')}
          </dt>
          <dd className="text-heading-h5 tabular-nums">
            {formatNumber(locale, location.skuCount)}
          </dd>
        </div>
        <div>
          <dt className="text-body-small text-muted-foreground">
            {t('admin.inventory.card.units')}
          </dt>
          <dd className="text-heading-h5 tabular-nums">{formatNumber(locale, location.onHand)}</dd>
        </div>
      </dl>
      <div className="flex flex-col gap-2">
        <div className="flex justify-between text-body-small text-muted-foreground">
          <span>{t('admin.inventory.card.capacity')}</span>
          <span className="tabular-nums">
            {location.capacityPercent === null
              ? t('admin.inventory.card.noCapacity')
              : formatNumber(locale, location.capacityPercent / 100, { style: 'percent' })}
          </span>
        </div>
        <Progress
          value={location.capacityPercent ?? 0}
          aria-label={t('admin.inventory.card.capacity')}
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-body-small text-muted-foreground">
          {t('admin.inventory.card.linkedStores')}
        </span>
        {location.stores.length === 0 ? (
          <span className="text-body-small text-muted-foreground">
            {t('admin.inventory.card.noStores')}
          </span>
        ) : (
          <span className="flex gap-1">
            {location.stores.map((store) => (
              <Avatar
                key={store.storeId}
                size="sm"
                initials={readInitials(readStoreName(store.storeId))}
                aria-label={readStoreName(store.storeId)}
              />
            ))}
          </span>
        )}
      </div>
    </li>
  );
}

/**
 * Screen 11 with the inventory messages.
 *
 * @returns The page.
 */
export function WarehousesPage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <WarehouseListPage />
    </InventoryMessages>
  );
}

/** How screen 11's stock table is grouped. */
type StockGrouping = 'store' | 'sku';

/**
 * The chosen location's stock (screen 11): by store (SKUs, on hand, reserved, available, low
 * stock) or by SKU (each store's quantity of it). Only stores in the person's reach appear.
 *
 * @param props - The account, the location, and store names.
 * @returns The section.
 * @see fetchLocationStock - low-stock counts and SKUs.
 */
function LocationStockSection({
  accountId,
  location,
  readStoreName,
}: {
  readonly accountId: string;
  readonly location: LocationRecord;
  readonly readStoreName: (storeId: string) => string;
}): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const [grouping, setGrouping] = useState<StockGrouping>('store');
  const stock = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'location-stock', location.id),
    queryFn: () => fetchLocationStock(accountId, location.id),
    enabled: location.stores.length > 0,
  });
  const lowStock = new Map(
    (stock.data?.stores ?? []).map((row) => [row.storeId, row.lowStockCount]),
  );
  const title = t('admin.inventory.stock.title', { name: location.name });
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-heading-h5">{title}</h2>
          <p className="text-body-small text-muted-foreground">
            {t('admin.inventory.stock.description')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label={title} className="flex rounded-md bg-muted p-1">
            {(['store', 'sku'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={grouping === value}
                className={mergeClassNames(
                  'rounded-sm px-3 py-1 text-label-default text-muted-foreground',
                  grouping === value && 'bg-background text-foreground shadow-sm',
                )}
                onClick={() => {
                  setGrouping(value);
                }}
              >
                {value === 'store'
                  ? t('admin.inventory.stock.byStore')
                  : t('admin.inventory.stock.bySku')}
              </button>
            ))}
          </div>
          <Button variant="outline" asChild>
            <Link to="/warehouses/$locationId" params={{ locationId: location.id }}>
              {t('admin.inventory.stock.open')}
            </Link>
          </Button>
        </div>
      </div>
      {location.stores.length === 0 ? (
        <p className="text-body-small text-muted-foreground">{t('admin.inventory.stock.none')}</p>
      ) : grouping === 'store' ? (
        <Table label={title}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.inventory.stock.store')}</TableHead>
              <TableHead className="text-end">{t('admin.inventory.stock.skus')}</TableHead>
              <TableHead className="text-end">{t('admin.inventory.stock.onHand')}</TableHead>
              <TableHead className="text-end">{t('admin.inventory.stock.reserved')}</TableHead>
              <TableHead className="text-end">{t('admin.inventory.stock.available')}</TableHead>
              <TableHead>{t('admin.inventory.stock.lowStock')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {location.stores.map((store) => {
              const low = lowStock.get(store.storeId);
              return (
                <TableRow key={store.storeId}>
                  <TableCell>
                    <span className="flex items-center gap-3">
                      <Avatar
                        size="sm"
                        initials={readInitials(readStoreName(store.storeId))}
                        aria-hidden="true"
                      />
                      <bdi>{readStoreName(store.storeId)}</bdi>
                    </span>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, store.skuCount)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, store.onHand)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, store.reserved)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, store.available)}
                  </TableCell>
                  <TableCell>
                    {low === undefined ? (
                      '—'
                    ) : (
                      <Badge variant={low > 0 ? 'warning' : 'secondary'}>
                        {t('admin.inventory.stock.lowCount', { count: low })}
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : !stock.data ? (
        <Skeleton className="h-32 w-full" />
      ) : stock.data.skus.length === 0 ? (
        <p className="text-body-small text-muted-foreground">
          {t('admin.inventory.stock.skuNone')}
        </p>
      ) : (
        <Table label={title}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.inventory.stock.sku')}</TableHead>
              {location.stores.map((store) => (
                <TableHead key={store.storeId} className="text-end">
                  <bdi>{readStoreName(store.storeId)}</bdi>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {stock.data.skus.map((row) => (
              <TableRow key={`${row.sku ?? ''}:${formatVariantLabel(row)}`}>
                <TableCell>
                  <span className="flex flex-col">
                    <bdi className="text-body-default">
                      {row.sku ?? t('admin.inventory.stock.noSku')}
                    </bdi>
                    <bdi className="text-body-small text-muted-foreground">
                      {formatVariantLabel(row)}
                    </bdi>
                  </span>
                </TableCell>
                {location.stores.map((store) => {
                  const share = row.stores.find((entry) => entry.storeId === store.storeId);
                  return (
                    <TableCell
                      key={store.storeId}
                      className={mergeClassNames(
                        'text-end tabular-nums',
                        (share?.status === 'low' || share?.status === 'out') && 'text-destructive',
                      )}
                    >
                      {share ? formatNumber(locale, share.onHand) : '—'}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/**
 * The shared warehouses page.
 *
 * @returns The page.
 */
function WarehouseListPage(): React.JSX.Element {
  const { t } = useI18n<InventoryCatalog>();
  const { accountId, country, canEdit, readStoreName } = useInventoryAccount();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'locations'),
    queryFn: () => fetchLocationList(accountId),
    enabled: accountId !== '',
  });
  const save = useMutation({
    mutationFn: (input: LocationInput) => saveLocationRecord(accountId, null, input),
    onSuccess: async (location) => {
      setAdding(false);
      showToast({ variant: 'success', title: t('admin.inventory.location.saved') });
      await queryClient.invalidateQueries({ queryKey: buildInventoryQueryKey(accountId) });
      await navigate({ to: '/warehouses/$locationId', params: { locationId: location.id } });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.inventory.error.save') });
    },
  });
  const locations = list.data ?? [];
  const chosen = locations.find((location) => location.id === chosenId) ?? locations[0];

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.inventory.warehouses.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.inventory.warehouses.description')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" icon="truck" asChild>
            <Link to="/warehouses/transfers">{t('admin.inventory.warehouses.transfers')}</Link>
          </Button>
          {canEdit && (
            <Button variant="outline" icon="truck" asChild>
              <Link to="/warehouses/transfers/new">{t('admin.inventory.warehouses.transfer')}</Link>
            </Button>
          )}
          {canEdit && (
            <Button
              icon="plus"
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('admin.inventory.warehouses.add')}
            </Button>
          )}
        </div>
      </header>

      {list.error ? (
        <LoadErrorAlert
          title={t('admin.inventory.error.load')}
          onRetry={() => {
            void list.refetch();
          }}
        />
      ) : !list.data ? (
        <div className="grid gap-4 md:grid-cols-3" aria-busy="true">
          <span className="sr-only">{t('common.loading')}</span>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-56 w-full" />
          ))}
        </div>
      ) : locations.length === 0 ? (
        <div className="rounded-lg border border-border py-16">
          <EmptyState
            icon="warehouse"
            title={t('admin.inventory.empty.title')}
            description={t('admin.inventory.empty.body')}
          />
        </div>
      ) : (
        <>
          <ul
            className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
            aria-label={t('admin.inventory.warehouses.list')}
          >
            {locations.map((location) => (
              <LocationCard
                key={location.id}
                location={location}
                selected={location.id === chosen?.id}
                readStoreName={readStoreName}
                onSelect={() => {
                  setChosenId(location.id);
                }}
              />
            ))}
          </ul>
          {chosen && (
            <LocationStockSection
              accountId={accountId}
              location={chosen}
              readStoreName={readStoreName}
            />
          )}
        </>
      )}

      <LocationDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('admin.inventory.location.addTitle')}
        location={null}
        country={country}
        pending={save.isPending}
        onSave={(input) => {
          save.mutate(input);
        }}
      />
    </section>
  );
}
