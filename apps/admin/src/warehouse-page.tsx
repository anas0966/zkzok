/**
 * Warehouse details (Figma 87): one location's units on hand, incoming and capacity, the
 * stores linked to it (what each fulfils, its priority, its units, whether it sells from
 * here), its address, and editing, archiving, linking a store and moving stock.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Icon,
  IconButton,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { shouldRetryUnlessMissing } from './catalog-shared.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import {
  fetchLocationRecord,
  linkWarehouseToStore,
  saveLocationRecord,
  updateLocationArchived,
  updateStoreLocationLink,
  type LocationInput,
} from './inventory-api.ts';
import {
  InventoryMessages,
  LocationDialog,
  buildInventoryQueryKey,
  formatLocationPlace,
  useInventoryAccount,
  PickOneDialog,
} from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';
import { NotFoundPage } from './pages.tsx';
import { readStoreInitials } from './warehouses-page.tsx';

/**
 * Reads the page's address parameter: the location.
 *
 * @param params - The route's parameters.
 * @returns The location id.
 */
export function readLocationParam(params: unknown): string {
  const record = (params ?? {}) as Record<string, unknown>;
  return typeof record['locationId'] === 'string' ? record['locationId'] : '';
}

/**
 * One figure of the location (units, incoming, capacity) with its icon and note.
 *
 * @param props - Label, value, icon and an optional note.
 * @returns The card.
 */
function FigureCard({
  label,
  value,
  icon,
  note,
}: {
  readonly label: string;
  readonly value: string;
  readonly icon: 'box' | 'truck' | 'warehouse';
  readonly note?: string;
}): React.JSX.Element {
  return (
    <Card>
      <CardContent className="flex flex-col gap-1 pt-6">
        <span className="flex items-center justify-between text-body-small text-muted-foreground">
          {label}
          <Icon name={icon} size={16} />
        </span>
        <span className="text-heading-h3 tabular-nums">{value}</span>
        {note && <span className="text-body-small text-muted-foreground">{note}</span>}
      </CardContent>
    </Card>
  );
}

/**
 * Screen 87 with the inventory messages.
 *
 * @returns The page.
 */
export function WarehousePage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <WarehouseDetails />
    </InventoryMessages>
  );
}

/**
 * The warehouse details page.
 *
 * @returns The page.
 */
function WarehouseDetails(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  // The router imports this page, so its route types would be circular here; read and check.
  const locationId = readLocationParam(useParams({ strict: false }) as unknown);
  const { accountId, stores, country, canEdit, readStoreName } = useInventoryAccount();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [linkStoreId, setLinkStoreId] = useState('');
  const record = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'location', locationId),
    queryFn: () => fetchLocationRecord(accountId, locationId),
    enabled: accountId !== '',
    retry: shouldRetryUnlessMissing,
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: buildInventoryQueryKey(accountId) });
  const reportError = () => {
    showToast({ variant: 'error', title: t('admin.inventory.error.save') });
  };
  const save = useMutation({
    mutationFn: (input: LocationInput) => saveLocationRecord(accountId, locationId, input),
    onSuccess: async () => {
      setEditing(false);
      showToast({ variant: 'success', title: t('admin.inventory.location.saved') });
      await refresh();
    },
    onError: reportError,
  });
  const archive = useMutation({
    mutationFn: (archived: boolean) => updateLocationArchived(accountId, locationId, archived),
    onSuccess: refresh,
    onError: (error) => {
      showToast({
        variant: 'error',
        title: t(
          error instanceof GraphqlRequestError && error.code === 'INVALID_STATE'
            ? 'admin.inventory.detail.archiveBlocked'
            : 'admin.inventory.error.save',
        ),
      });
    },
  });
  const toggle = useMutation({
    mutationFn: ({ storeId, enabled }: { storeId: string; enabled: boolean }) =>
      updateStoreLocationLink(storeId, locationId, { enabled }),
    onSuccess: refresh,
    onError: reportError,
  });
  const link = useMutation({
    mutationFn: (storeId: string) => linkWarehouseToStore(storeId, locationId),
    onSuccess: async () => {
      setLinking(false);
      showToast({ variant: 'success', title: t('admin.inventory.linked.linked') });
      await refresh();
    },
    onError: reportError,
  });

  if (record.error instanceof GraphqlRequestError && record.error.code === 'NOT_FOUND') {
    return <NotFoundPage />;
  }
  if (record.error) {
    return <p role="alert">{t('admin.inventory.detail.error')}</p>;
  }
  const location = record.data;
  if (!location) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  const unlinked = stores.filter(
    (store) =>
      store.status !== 'archived' && !location.stores.some((share) => share.storeId === store.id),
  );
  const place = [location.addressLine, formatLocationPlace(t, locale, location)]
    .filter(Boolean)
    .join(' · ');

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          to="/warehouses"
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.inventory.warehouses.title')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-center gap-3">
              <h1 className="truncate text-heading-h3">
                <bdi>{location.name}</bdi>
              </h1>
              <Badge variant={location.archived ? 'outline' : 'success'}>
                {t(
                  location.archived
                    ? 'admin.inventory.detail.archived'
                    : 'admin.inventory.detail.active',
                )}
              </Badge>
            </div>
            <p className="text-body-default text-muted-foreground">
              {place} · {t(`admin.inventory.kind.${location.kind}`)}
            </p>
          </div>
          {canEdit && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                icon="pencil"
                onClick={() => {
                  setEditing(true);
                }}
              >
                {t('admin.inventory.detail.edit')}
              </Button>
              {!location.archived && (
                <Button icon="truck" asChild>
                  <Link to="/warehouses/transfers/new">
                    {t('admin.inventory.warehouses.transfer')}
                  </Link>
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    icon="more"
                    variant="outline"
                    label={t('admin.inventory.detail.more')}
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    icon="box"
                    onSelect={() => {
                      archive.mutate(!location.archived);
                    }}
                  >
                    {t(
                      location.archived
                        ? 'admin.inventory.detail.restore'
                        : 'admin.inventory.detail.archive',
                    )}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <FigureCard
          label={t('admin.inventory.detail.onHand')}
          value={formatNumber(locale, location.onHand)}
          icon="box"
        />
        <FigureCard
          label={t('admin.inventory.detail.incoming')}
          value={formatNumber(locale, location.incoming)}
          icon="truck"
          note={t('admin.inventory.detail.incomingHelp')}
        />
        <FigureCard
          label={t('admin.inventory.detail.capacity')}
          value={
            location.capacityPercent === null
              ? '—'
              : formatNumber(locale, location.capacityPercent / 100, { style: 'percent' })
          }
          icon="warehouse"
          note={
            location.capacityUnits === null
              ? t('admin.inventory.card.noCapacity')
              : t('admin.inventory.detail.capacityFree', {
                  count: Math.max(location.capacityUnits - location.onHand, 0),
                })
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader
            title={t('admin.inventory.linked.title')}
            description={t('admin.inventory.linked.description')}
          >
            {canEdit && !location.archived && (
              <Button
                variant="outline"
                icon="link"
                className="mt-2 self-start"
                onClick={() => {
                  setLinkStoreId(unlinked[0]?.id ?? '');
                  setLinking(true);
                }}
              >
                {t('admin.inventory.linked.link')}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {location.stores.length === 0 ? (
              <p className="text-body-small text-muted-foreground">
                {t('admin.inventory.stock.none')}
              </p>
            ) : (
              <Table label={t('admin.inventory.linked.title')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('admin.inventory.linked.store')}</TableHead>
                    <TableHead>{t('admin.inventory.linked.fulfils')}</TableHead>
                    <TableHead>{t('admin.inventory.linked.priority')}</TableHead>
                    <TableHead className="text-end">{t('admin.inventory.linked.units')}</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">
                        {t('admin.inventory.linked.enabled', { store: '' })}
                      </span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {location.stores.map((share) => {
                    const name = readStoreName(share.storeId);
                    const fulfils = [
                      share.fulfilsOnline ? t('admin.inventory.linked.online') : null,
                      share.pickup ? t('admin.inventory.linked.pickup') : null,
                    ].filter(Boolean);
                    return (
                      <TableRow key={share.storeId}>
                        <TableCell>
                          <span className="flex items-center gap-3">
                            <Avatar
                              size="sm"
                              initials={readStoreInitials(name)}
                              aria-hidden="true"
                            />
                            <bdi>{name}</bdi>
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary">
                            {fulfils.length > 0
                              ? fulfils.join(' · ')
                              : t('admin.inventory.linked.notForOrders')}
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {formatNumber(locale, share.priority)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatNumber(locale, share.onHand)}
                        </TableCell>
                        <TableCell>
                          <Switch
                            aria-label={t('admin.inventory.linked.enabled', { store: name })}
                            checked={share.enabled}
                            disabled={!canEdit || toggle.isPending}
                            onCheckedChange={(enabled) => {
                              toggle.mutate({ storeId: share.storeId, enabled });
                            }}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader title={t('admin.inventory.detail.address')} />
          <CardContent className="flex flex-col gap-2 text-body-default">
            {location.addressLine || location.city ? (
              <>
                {location.addressLine && <bdi>{location.addressLine}</bdi>}
                <span>{formatLocationPlace(t, locale, location)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">{t('admin.inventory.detail.noAddress')}</span>
            )}
            {location.phone && (
              <span dir="ltr" className="self-start">
                {location.phone}
              </span>
            )}
          </CardContent>
        </Card>
      </div>

      <LocationDialog
        open={editing}
        onOpenChange={setEditing}
        title={t('admin.inventory.location.editTitle')}
        location={location}
        country={country}
        pending={save.isPending}
        onSave={(input) => {
          save.mutate(input);
        }}
      />
      <PickOneDialog
        open={linking}
        onOpenChange={setLinking}
        title={t('admin.inventory.linked.dialogTitle')}
        label={t('admin.inventory.linked.dialogStore')}
        emptyText={t('admin.inventory.linked.dialogNone')}
        options={unlinked.map((store) => [store.id, store.name] as const)}
        value={linkStoreId}
        onChange={setLinkStoreId}
        pending={link.isPending}
        onConfirm={(id) => {
          link.mutate(id);
        }}
      />
    </section>
  );
}
