/**
 * Shared warehouses (Figma 11): the account's locations as cards (units, SKUs, capacity,
 * linked stores), the chosen one's stock by store, and the ways to add a warehouse and move
 * stock. Totals count only the stores the person's role reaches.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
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
  buildInventoryQueryKey,
  formatLocationPlace,
  useInventoryAccount,
} from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';

/** Splits names into user-perceived characters (an initial may be more than one code unit). */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The initials of a store's name, for its avatar.
 *
 * @param name - The store's name.
 * @returns Up to two letters.
 */
export function readStoreInitials(name: string): string {
  return name
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => GRAPHEMES.segment(word)[Symbol.iterator]().next().value?.segment ?? '')
    .join('')
    .toUpperCase();
}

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
                initials={readStoreInitials(readStoreName(store.storeId))}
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

/**
 * The shared warehouses page.
 *
 * @returns The page.
 */
function WarehouseListPage(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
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
            <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-col gap-1">
                  <h2 className="text-heading-h5">
                    {t('admin.inventory.stock.title', { name: chosen.name })}
                  </h2>
                  <p className="text-body-small text-muted-foreground">
                    {t('admin.inventory.stock.description')}
                  </p>
                </div>
                <Button variant="outline" asChild>
                  <Link to="/warehouses/$locationId" params={{ locationId: chosen.id }}>
                    {t('admin.inventory.stock.open')}
                  </Link>
                </Button>
              </div>
              {chosen.stores.length === 0 ? (
                <p className="text-body-small text-muted-foreground">
                  {t('admin.inventory.stock.none')}
                </p>
              ) : (
                <Table label={t('admin.inventory.stock.title', { name: chosen.name })}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('admin.inventory.stock.store')}</TableHead>
                      <TableHead className="text-end">{t('admin.inventory.stock.skus')}</TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.stock.onHand')}
                      </TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.stock.reserved')}
                      </TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.stock.available')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {chosen.stores.map((store) => (
                      <TableRow key={store.storeId}>
                        <TableCell>
                          <span className="flex items-center gap-3">
                            <Avatar
                              size="sm"
                              initials={readStoreInitials(readStoreName(store.storeId))}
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
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </section>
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
