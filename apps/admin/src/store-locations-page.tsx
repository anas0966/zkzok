/**
 * Store settings · Locations (Figma 44): where a store keeps stock and fulfils orders, in
 * priority order (moved up and down), each location's type, online orders and pickup, a
 * shared warehouse linked or a location of the store's own added, the fulfilment rule, and
 * whether other stores' stock is protected. Each change saves at once.
 * @module admin
 */
import { buildInventoryQueryKey } from './stock-api.ts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
  IconButton,
  Radio,
  RadioGroup,
  Skeleton,
  Switch,
  mergeClassNames,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { LoadErrorAlert, buildProductQueryKey } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import {
  addOwnStoreLocation,
  fetchLocationList,
  fetchStoreLocationList,
  linkWarehouseToStore,
  removeWarehouseFromStore,
  sortStoreLocationLinks,
  submitInventorySettings,
  updateStoreLocationLink,
  type InventorySettingsInput,
  type LocationInput,
  type LocationLinkInput,
  type StoreLocationRecord,
  type StoreLocationsRecord,
} from './inventory-api.ts';
import {
  InventoryMessages,
  LocationDialog,
  formatLocationPlace,
  type InventoryTranslate,
  PickOneDialog,
} from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';
import { moveListItem } from './product-editor/media-card.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';

/**
 * A store location's type as the table shows it: shared warehouse, shared third party, or
 * the store's own.
 *
 * @param t - The translator.
 * @param row - The location.
 * @returns The label and whether it is shared.
 */
export function describeStoreLocationType(
  t: InventoryTranslate,
  row: Pick<StoreLocationRecord, 'shared' | 'kind'>,
): string {
  if (!row.shared) return t('admin.inventory.storeLocations.typeOwn');
  return t(
    row.kind === 'third_party'
      ? 'admin.inventory.storeLocations.typeShared3pl'
      : 'admin.inventory.storeLocations.typeShared',
  );
}

/**
 * The store's settings navigation (Figma 44's side list); more settings join it later.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The navigation.
 */
function StoreSettingsNav({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<InventoryCatalog>();
  return (
    <nav aria-label={t('admin.inventory.settingsNav.label')} className="flex flex-col gap-0.5">
      <Link
        to="/s/$storeId/settings/locations"
        params={{ storeId }}
        className="flex items-center gap-2 rounded-md px-3 py-2 text-label-default outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-[status=active]:bg-muted"
      >
        <Icon name="warehouse" size={16} />
        {t('admin.inventory.settingsNav.locations')}
      </Link>
    </nav>
  );
}

/**
 * Screen 44 with the inventory messages.
 *
 * @returns The page.
 */
export function StoreLocationsPage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <StoreLocationSettings />
    </InventoryMessages>
  );
}

/**
 * The store's locations page.
 *
 * @returns The page.
 */
function StoreLocationSettings(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkId, setLinkId] = useState('');
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildInventoryQueryKey(storeId, 'storeLocations');
  const record = useQuery({ queryKey: key, queryFn: () => fetchStoreLocationList(storeId) });
  const accountId = store.data?.accountId ?? '';
  const shared = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'locations'),
    queryFn: () => fetchLocationList(accountId),
    enabled: linking && accountId !== '',
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );

  /**
   * Puts a store's new location list into the cache.
   *
   * @param locations - The list the server answered with.
   */
  const applyLocations = (locations: readonly StoreLocationRecord[]): void => {
    queryClient.setQueryData(key, (current: StoreLocationsRecord | undefined) =>
      current ? { ...current, storeLocations: [...locations] } : current,
    );
    showToast({ variant: 'success', title: t('admin.inventory.storeLocations.saved') });
  };
  const reportError = (error: unknown): void => {
    showToast({
      variant: 'error',
      title: t(
        error instanceof GraphqlRequestError && error.code === 'INVALID_STATE'
          ? 'admin.inventory.storeLocations.unlinkBlocked'
          : 'admin.inventory.error.save',
      ),
    });
  };
  const sort = useMutation({
    mutationFn: (ids: readonly string[]) => sortStoreLocationLinks(storeId, ids),
    onSuccess: applyLocations,
    onError: reportError,
  });
  const change = useMutation({
    mutationFn: ({ locationId, input }: { locationId: string; input: LocationLinkInput }) =>
      updateStoreLocationLink(storeId, locationId, input),
    onSuccess: applyLocations,
    onError: reportError,
  });
  const unlink = useMutation({
    mutationFn: (locationId: string) => removeWarehouseFromStore(storeId, locationId),
    onSuccess: applyLocations,
    onError: reportError,
  });
  const link = useMutation({
    mutationFn: (locationId: string) => linkWarehouseToStore(storeId, locationId),
    onSuccess: (locations) => {
      setLinking(false);
      applyLocations(locations);
    },
    onError: reportError,
  });
  const add = useMutation({
    mutationFn: (input: LocationInput) => addOwnStoreLocation(storeId, input),
    onSuccess: (locations) => {
      setAdding(false);
      applyLocations(locations);
    },
    onError: reportError,
  });
  const settings = useMutation({
    mutationFn: (input: InventorySettingsInput) => submitInventorySettings(storeId, input),
    onSuccess: (saved) => {
      queryClient.setQueryData(key, (current: StoreLocationsRecord | undefined) =>
        current ? { ...current, storeInventorySettings: saved } : current,
      );
      showToast({ variant: 'success', title: t('admin.inventory.storeLocations.saved') });
    },
    onError: reportError,
  });

  const rows = record.data?.storeLocations ?? [];
  const current = record.data?.storeInventorySettings;
  const linkable = (shared.data ?? []).filter(
    (location) =>
      location.shared && !location.archived && !rows.some((row) => row.locationId === location.id),
  );
  const ids = rows.map((row) => row.locationId);
  // The dialog shows the first warehouse until another is chosen.
  const chosenLinkId = linkId || (linkable[0]?.id ?? '');

  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <StoreSettingsNav storeId={storeId} />
      <section className="flex min-w-0 flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-heading-h3">{t('admin.inventory.storeLocations.title')}</h1>
            <p className="text-body-default text-muted-foreground">
              {t('admin.inventory.storeLocations.description', { store: store.data?.name ?? '' })}
            </p>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                icon="link"
                onClick={() => {
                  setLinkId('');
                  setLinking(true);
                }}
              >
                {t('admin.inventory.storeLocations.link')}
              </Button>
              <Button
                icon="plus"
                onClick={() => {
                  setAdding(true);
                }}
              >
                {t('admin.inventory.storeLocations.add')}
              </Button>
            </div>
          )}
        </header>

        {record.error ? (
          <LoadErrorAlert
            title={t('admin.inventory.storeLocations.error')}
            onRetry={() => {
              void record.refetch();
            }}
          />
        ) : !record.data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <>
            <Card>
              <CardContent className="pt-6">
                {rows.length === 0 ? (
                  <p className="text-body-small text-muted-foreground">
                    {t('admin.inventory.storeLocations.empty')}
                  </p>
                ) : (
                  <>
                    <div
                      aria-hidden="true"
                      className="hidden grid-cols-[auto_minmax(0,1fr)_10rem_8rem_4rem_auto] gap-3 border-b border-border pb-2 text-label-default text-muted-foreground md:grid"
                    >
                      <span className="w-9" />
                      <span>{t('admin.inventory.storeLocations.location')}</span>
                      <span>{t('admin.inventory.storeLocations.type')}</span>
                      <span>{t('admin.inventory.storeLocations.online')}</span>
                      <span>{t('admin.inventory.storeLocations.pickup')}</span>
                      <span className="w-9" />
                    </div>
                    <ol
                      className="flex flex-col divide-y divide-border"
                      aria-label={t('admin.inventory.storeLocations.title')}
                    >
                      {rows.map((row, index) => (
                        <li
                          key={row.locationId}
                          className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-3 md:grid-cols-[auto_minmax(0,1fr)_10rem_8rem_4rem_auto]"
                        >
                          <span className="flex flex-col">
                            {canEdit && (
                              <>
                                <IconButton
                                  icon="up"
                                  variant="ghost"
                                  disabled={index === 0 || sort.isPending}
                                  label={t('admin.inventory.storeLocations.moveUp', {
                                    name: row.name,
                                  })}
                                  onClick={() => {
                                    sort.mutate(moveListItem(ids, index, index - 1));
                                  }}
                                />
                                <IconButton
                                  icon="down"
                                  variant="ghost"
                                  disabled={index === rows.length - 1 || sort.isPending}
                                  label={t('admin.inventory.storeLocations.moveDown', {
                                    name: row.name,
                                  })}
                                  onClick={() => {
                                    sort.mutate(moveListItem(ids, index, index + 1));
                                  }}
                                />
                              </>
                            )}
                          </span>
                          <span className="flex min-w-0 flex-col">
                            <bdi className="truncate text-label-default">{row.name}</bdi>
                            <span className="truncate text-body-small text-muted-foreground">
                              {[
                                formatLocationPlace(t, locale, row),
                                row.shared && row.otherStoreIds.length > 0
                                  ? t('admin.inventory.storeLocations.sharedWith', {
                                      count: row.otherStoreIds.length,
                                    })
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          <span className="hidden md:block">
                            <Badge variant={row.shared ? 'info' : 'outline'}>
                              {describeStoreLocationType(t, row)}
                            </Badge>
                          </span>
                          <span className="hidden md:block">
                            <Badge
                              variant={row.fulfilsOnline && index === 0 ? 'default' : 'secondary'}
                            >
                              {row.fulfilsOnline
                                ? t('admin.inventory.storeLocations.priority', {
                                    position: row.priority,
                                  })
                                : t('admin.inventory.storeLocations.onlineOff')}
                            </Badge>
                          </span>
                          <span className="hidden md:block">
                            <Switch
                              aria-label={t('admin.inventory.storeLocations.pickupFor', {
                                name: row.name,
                              })}
                              checked={row.pickup}
                              disabled={!canEdit || change.isPending}
                              onCheckedChange={(pickup) => {
                                change.mutate({ locationId: row.locationId, input: { pickup } });
                              }}
                            />
                          </span>
                          {canEdit ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <IconButton
                                  icon="more"
                                  variant="ghost"
                                  label={t('admin.inventory.storeLocations.rowActions', {
                                    name: row.name,
                                  })}
                                />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem
                                  onSelect={() => {
                                    change.mutate({
                                      locationId: row.locationId,
                                      input: { fulfilsOnline: !row.fulfilsOnline },
                                    });
                                  }}
                                >
                                  {t(
                                    row.fulfilsOnline
                                      ? 'admin.inventory.storeLocations.onlineStop'
                                      : 'admin.inventory.storeLocations.onlineStart',
                                  )}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onSelect={() => {
                                    change.mutate({
                                      locationId: row.locationId,
                                      input: { pickup: !row.pickup },
                                    });
                                  }}
                                >
                                  {t('admin.inventory.storeLocations.pickupFor', {
                                    name: row.name,
                                  })}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  icon="trash"
                                  destructive
                                  onSelect={() => {
                                    unlink.mutate(row.locationId);
                                  }}
                                >
                                  {t('admin.inventory.storeLocations.unlink')}
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          ) : (
                            <span />
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                )}
              </CardContent>
            </Card>

            {current && (
              <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_20rem]">
                <Card>
                  <CardHeader title={t('admin.inventory.rules.title')} />
                  <CardContent>
                    <RadioGroup
                      value={current.fulfilmentRule}
                      disabled={!canEdit}
                      aria-label={t('admin.inventory.rules.title')}
                      onValueChange={(value) => {
                        settings.mutate({
                          ...current,
                          fulfilmentRule: value as InventorySettingsInput['fulfilmentRule'],
                        });
                      }}
                    >
                      {(['priority', 'closest'] as const).map((rule) => (
                        <div
                          key={rule}
                          className={mergeClassNames(
                            'rounded-lg border p-4',
                            current.fulfilmentRule === rule ? 'border-foreground' : 'border-border',
                          )}
                        >
                          <Radio
                            value={rule}
                            label={
                              <span className="flex flex-col">
                                <span className="text-label-default">
                                  {t(`admin.inventory.rules.${rule}`)}
                                </span>
                                {rule === 'priority' && (
                                  <span className="text-body-small text-muted-foreground">
                                    {t('admin.inventory.rules.priorityHelp')}
                                  </span>
                                )}
                              </span>
                            }
                          />
                        </div>
                      ))}
                    </RadioGroup>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader title={t('admin.inventory.shared.title')} />
                  <CardContent className="flex flex-col gap-4">
                    <p className="text-body-small text-muted-foreground">
                      {t('admin.inventory.shared.body', { store: store.data?.name ?? '' })}
                    </p>
                    <Checkbox
                      label={t('admin.inventory.shared.protect')}
                      checked={current.protectOtherStores}
                      disabled={!canEdit}
                      onCheckedChange={(checked) => {
                        settings.mutate({ ...current, protectOtherStores: checked === true });
                      }}
                    />
                  </CardContent>
                </Card>
              </div>
            )}
          </>
        )}
      </section>

      <LocationDialog
        open={adding}
        onOpenChange={setAdding}
        title={t('admin.inventory.location.addOwnTitle')}
        location={null}
        country={store.data?.country ?? 'JO'}
        pending={add.isPending}
        onSave={(input) => {
          add.mutate(input);
        }}
      />
      <PickOneDialog
        open={linking}
        onOpenChange={setLinking}
        title={t('admin.inventory.storeLocations.linkTitle')}
        label={t('admin.inventory.storeLocations.linkChoose')}
        emptyText={
          shared.isPending && accountId !== ''
            ? t('common.loading')
            : t('admin.inventory.storeLocations.linkNone')
        }
        options={linkable.map((location) => [location.id, location.name] as const)}
        value={chosenLinkId}
        onChange={setLinkId}
        pending={link.isPending}
        onConfirm={(id) => {
          link.mutate(id);
        }}
      />
    </div>
  );
}
