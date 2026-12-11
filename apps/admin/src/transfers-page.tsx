/**
 * Stock transfers (Figma 88 and its list): the account's transfers with their state and the
 * actions each allows (send a draft, receive one in transit, cancel), and the new transfer
 * form with its route, items (what the source and destination hold), shipping and summary.
 * @module admin
 */
import { buildInventoryQueryKey } from './stock-api.ts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { TRANSFER_REASONS, type TransferStatus } from '@zkzok/core/inventory/rules';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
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
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { LoadErrorAlert } from './catalog-shared.tsx';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import {
  fetchLocationList,
  fetchTransferList,
  fetchTransferStockRows,
  submitTransfer,
  updateTransferState,
  type TransferInput,
  type TransferRecord,
} from './inventory-api.ts';
import {
  normalizeTransferQuantity,
  convertTransferFormToInput,
  isTransferRouteReady,
  type TransferRouteForm,
} from './inventory-form.ts';
import { InventoryMessages, useInventoryAccount } from './inventory-parts.tsx';
import type { InventoryCatalog } from './messages.ts';

/** The select value meaning "not chosen yet" (a select item cannot be empty). */
const NOT_CHOSEN = '\u0000';

/**
 * Reads a select's value: "not chosen" becomes empty.
 *
 * @param value - The select's value.
 * @returns The id, or empty.
 */
function readChoice(value: string): string {
  return value === NOT_CHOSEN ? '' : value;
}

/** The badge of each transfer state. */
const STATUS_BADGES = {
  draft: 'outline',
  in_transit: 'info',
  received: 'success',
  cancelled: 'secondary',
} as const satisfies Record<TransferStatus, 'outline' | 'info' | 'success' | 'secondary'>;

/**
 * The actions a transfer in a state allows.
 *
 * @param status - Its state.
 * @returns The actions, in menu order.
 */
export function listTransferActions(status: TransferStatus): ('send' | 'receive' | 'cancel')[] {
  if (status === 'draft') return ['send', 'cancel'];
  if (status === 'in_transit') return ['receive', 'cancel'];
  return [];
}

/**
 * The transfers list with the inventory messages.
 *
 * @returns The page.
 */
export function TransfersPage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <TransferListPage />
    </InventoryMessages>
  );
}

/**
 * The transfers list.
 *
 * @returns The page.
 */
function TransferListPage(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const { accountId, canEdit, readStoreName } = useInventoryAccount();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const transfers = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'transfers'),
    queryFn: () => fetchTransferList(accountId),
    enabled: accountId !== '',
  });
  const locations = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'locations'),
    queryFn: () => fetchLocationList(accountId),
    enabled: accountId !== '',
  });
  const readLocationName = (id: string) =>
    locations.data?.find((location) => location.id === id)?.name ?? '…';
  const move = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'send' | 'receive' | 'cancel' }) =>
      updateTransferState(accountId, id, action),
    onSuccess: async (transfer) => {
      const done = {
        in_transit: 'admin.inventory.transfers.sent',
        received: 'admin.inventory.transfers.received',
        cancelled: 'admin.inventory.transfers.cancelled',
        draft: 'admin.inventory.transfers.sent',
      } as const;
      showToast({ variant: 'success', title: t(done[transfer.status]) });
      await queryClient.invalidateQueries({ queryKey: buildInventoryQueryKey(accountId) });
    },
    onError: (error) => {
      showToast({
        variant: 'error',
        title: t(
          error instanceof GraphqlRequestError && error.code === 'INSUFFICIENT_STOCK'
            ? 'admin.inventory.transfers.short'
            : 'admin.inventory.error.save',
        ),
      });
    },
  });

  /**
   * Describes which stores a transfer moves: one, or "from → to".
   *
   * @param transfer - The transfer.
   * @returns The text.
   */
  const describeStores = (transfer: TransferRecord): string =>
    transfer.fromStoreId === transfer.toStoreId
      ? readStoreName(transfer.fromStoreId)
      : t('admin.inventory.transfers.routeValue', {
          from: readStoreName(transfer.fromStoreId),
          to: readStoreName(transfer.toStoreId),
        });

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
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-heading-h3">{t('admin.inventory.transfers.title')}</h1>
            <p className="text-body-default text-muted-foreground">
              {t('admin.inventory.transfers.description')}
            </p>
          </div>
          {canEdit && (
            <Button icon="plus" asChild>
              <Link to="/warehouses/transfers/new">{t('admin.inventory.transfers.new')}</Link>
            </Button>
          )}
        </div>
      </header>
      {transfers.error ? (
        <LoadErrorAlert
          title={t('admin.inventory.error.load')}
          onRetry={() => {
            void transfers.refetch();
          }}
        />
      ) : !transfers.data ? (
        <Skeleton className="h-40 w-full" />
      ) : transfers.data.length === 0 ? (
        <p className="rounded-lg border border-border p-8 text-center text-body-default text-muted-foreground">
          {t('admin.inventory.transfers.empty')}
        </p>
      ) : (
        <Table label={t('admin.inventory.transfers.title')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('admin.inventory.transfers.number')}</TableHead>
              <TableHead>{t('admin.inventory.transfers.route')}</TableHead>
              <TableHead>{t('admin.inventory.transfers.stores')}</TableHead>
              <TableHead className="text-end">{t('admin.inventory.transfers.units')}</TableHead>
              <TableHead>{t('admin.inventory.transfers.status')}</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">{t('admin.inventory.transfers.status')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {transfers.data.map((transfer) => {
              const actions = canEdit ? listTransferActions(transfer.status) : [];
              const number = t('admin.inventory.transfers.numberValue', {
                number: transfer.number,
              });
              return (
                <TableRow key={transfer.id}>
                  <TableCell className="tabular-nums">{number}</TableCell>
                  <TableCell>
                    <bdi>
                      {t('admin.inventory.transfers.routeValue', {
                        from: readLocationName(transfer.fromLocationId),
                        to: readLocationName(transfer.toLocationId),
                      })}
                    </bdi>
                  </TableCell>
                  <TableCell className="text-body-small text-muted-foreground">
                    <bdi>{describeStores(transfer)}</bdi>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatNumber(locale, transfer.units)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_BADGES[transfer.status]}>
                      {t(`admin.inventory.status.${transfer.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {actions.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            icon="more"
                            variant="ghost"
                            label={t('admin.inventory.transfers.actions', {
                              number: transfer.number,
                            })}
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {actions.map((action) => (
                            <DropdownMenuItem
                              key={action}
                              destructive={action === 'cancel'}
                              onSelect={() => {
                                move.mutate({ id: transfer.id, action });
                              }}
                            >
                              {t(`admin.inventory.transfers.${action}`)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/**
 * Screen 88 with the inventory messages.
 *
 * @returns The page.
 */
export function NewTransferPage(): React.JSX.Element {
  return (
    <InventoryMessages>
      <TransferForm />
    </InventoryMessages>
  );
}

/**
 * The new transfer form.
 *
 * @returns The page.
 */
function TransferForm(): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const { accountId, readStoreName } = useInventoryAccount();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [route, setRoute] = useState<TransferRouteForm>({
    fromLocationId: '',
    toLocationId: '',
    fromStoreId: '',
    toStoreId: '',
  });
  const [reason, setReason] = useState<TransferInput['reason']>('restock');
  const [shipping, setShipping] = useState({ carrier: '', trackingNumber: '', expectedOn: '' });
  const [quantities, setQuantities] = useState<Readonly<Record<string, number>>>({});
  const locations = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'locations'),
    queryFn: () => fetchLocationList(accountId),
    enabled: accountId !== '',
  });
  const ready = isTransferRouteReady(route);
  const stock = useQuery({
    queryKey: buildInventoryQueryKey(accountId, 'transferStock', route),
    queryFn: () => fetchTransferStockRows(accountId, route),
    enabled: ready,
    placeholderData: keepPreviousData,
  });
  const save = useMutation({
    mutationFn: ({ input, send }: { input: TransferInput; send: boolean }) =>
      submitTransfer(accountId, input, send),
    onSuccess: async (transfer) => {
      showToast({
        variant: 'success',
        title: t(
          transfer.status === 'draft'
            ? 'admin.inventory.transfer.draftSaved'
            : 'admin.inventory.transfer.created',
        ),
      });
      await queryClient.invalidateQueries({ queryKey: buildInventoryQueryKey(accountId) });
      await navigate({ to: '/warehouses/transfers' });
    },
    onError: (error) => {
      showToast({
        variant: 'error',
        title: t(
          error instanceof GraphqlRequestError && error.code === 'INSUFFICIENT_STOCK'
            ? 'admin.inventory.transfers.short'
            : 'admin.inventory.error.save',
        ),
      });
    },
  });

  const open = (locations.data ?? []).filter((location) => !location.archived);
  const listStoresAt = (locationId: string) =>
    open.find((location) => location.id === locationId)?.stores.map((share) => share.storeId) ?? [];
  const sameLocation = route.fromLocationId !== '' && route.fromLocationId === route.toLocationId;
  const updateRoute = (change: Partial<TransferRouteForm>): void => {
    setRoute((current) => {
      const next = { ...current, ...change };
      const fromStores = listStoresAt(next.fromLocationId);
      const fromStoreId = fromStores.includes(next.fromStoreId)
        ? next.fromStoreId
        : (fromStores[0] ?? '');
      const sharing = next.fromLocationId !== '' && next.fromLocationId === next.toLocationId;
      const toStores = listStoresAt(next.toLocationId).filter(
        (id) => !sharing || id !== fromStoreId,
      );
      const toStoreId = sharing
        ? toStores.includes(next.toStoreId)
          ? next.toStoreId
          : (toStores[0] ?? '')
        : fromStoreId;
      return { ...next, fromStoreId, toStoreId };
    });
    setQuantities({});
  };
  const rows = ready ? (stock.data ?? []) : [];
  const picked = rows.filter(
    (row) =>
      row.toVariantId &&
      normalizeTransferQuantity(quantities[row.variant.id] ?? 0, row.atSource) > 0,
  );
  const units = picked.reduce(
    (total, row) =>
      total + normalizeTransferQuantity(quantities[row.variant.id] ?? 0, row.atSource),
    0,
  );
  const submit = (send: boolean): void => {
    const input = convertTransferFormToInput(
      { ...route, reason: sameLocation ? 'rebalance' : reason, ...shipping },
      rows,
      quantities,
    );
    if (!input) {
      showToast({ variant: 'error', title: t('admin.inventory.transfer.nothing') });
      return;
    }
    save.mutate({ input, send });
  };
  const locationOptions = open.map((location): [string, string] => [location.id, location.name]);
  const choose: [string, string] = [NOT_CHOSEN, t('admin.inventory.transfer.choose')];

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link
          to="/warehouses/transfers"
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.inventory.transfers.title')}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-heading-h3">{t('admin.inventory.transfer.newTitle')}</h1>
            <p className="text-body-default text-muted-foreground">
              {t('admin.inventory.transfer.description')}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={!ready || save.isPending}
              onClick={() => {
                submit(false);
              }}
            >
              {t('admin.inventory.transfer.saveDraft')}
            </Button>
            <Button
              disabled={!ready || save.isPending}
              onClick={() => {
                submit(true);
              }}
            >
              {t('admin.inventory.transfer.create')}
            </Button>
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title={t('admin.inventory.transfer.route')} />
            <CardContent className="flex flex-col gap-4">
              <div className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
                <div className="flex flex-col gap-2">
                  <span className="text-label-default">{t('admin.inventory.transfer.from')}</span>
                  <FilterSelect
                    className="w-full"
                    label={t('admin.inventory.transfer.from')}
                    value={route.fromLocationId || NOT_CHOSEN}
                    options={[choose, ...locationOptions]}
                    onChange={(value) => {
                      updateRoute({ fromLocationId: readChoice(value) });
                    }}
                  />
                </div>
                <IconButton
                  icon="right"
                  variant="outline"
                  className="rtl:rotate-180"
                  label={t('admin.inventory.transfer.swap')}
                  onClick={() => {
                    updateRoute({
                      fromLocationId: route.toLocationId,
                      toLocationId: route.fromLocationId,
                    });
                  }}
                />
                <div className="flex flex-col gap-2">
                  <span className="text-label-default">{t('admin.inventory.transfer.to')}</span>
                  <FilterSelect
                    className="w-full"
                    label={t('admin.inventory.transfer.to')}
                    value={route.toLocationId || NOT_CHOSEN}
                    options={[choose, ...locationOptions]}
                    onChange={(value) => {
                      updateRoute({ toLocationId: readChoice(value) });
                    }}
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <span className="text-label-default">{t('admin.inventory.transfer.store')}</span>
                  <FilterSelect
                    className="w-full"
                    label={t('admin.inventory.transfer.store')}
                    value={route.fromStoreId || NOT_CHOSEN}
                    options={[
                      choose,
                      ...listStoresAt(route.fromLocationId).map((id): [string, string] => [
                        id,
                        readStoreName(id),
                      ]),
                    ]}
                    onChange={(value) => {
                      updateRoute({ fromStoreId: readChoice(value) });
                    }}
                  />
                </div>
                {sameLocation ? (
                  <div className="flex flex-col gap-2">
                    <span className="text-label-default">
                      {t('admin.inventory.transfer.toStore')}
                    </span>
                    <FilterSelect
                      className="w-full"
                      label={t('admin.inventory.transfer.toStore')}
                      value={route.toStoreId || NOT_CHOSEN}
                      options={[
                        choose,
                        ...listStoresAt(route.toLocationId)
                          .filter((id) => id !== route.fromStoreId)
                          .map((id): [string, string] => [id, readStoreName(id)]),
                      ]}
                      onChange={(value) => {
                        updateRoute({ toStoreId: readChoice(value) });
                      }}
                    />
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <span className="text-label-default">
                      {t('admin.inventory.transfer.reason')}
                    </span>
                    <FilterSelect
                      className="w-full"
                      label={t('admin.inventory.transfer.reason')}
                      value={reason}
                      options={TRANSFER_REASONS.map((value): [string, string] => [
                        value,
                        t(`admin.inventory.transfer.reasons.${value}`),
                      ])}
                      onChange={(value) => {
                        setReason(value as TransferInput['reason']);
                      }}
                    />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader title={t('admin.inventory.transfer.items')} />
            <CardContent>
              {!ready ? (
                <p className="text-body-small text-muted-foreground">
                  {t('admin.inventory.transfer.chooseRoute')}
                </p>
              ) : stock.error ? (
                <p role="alert" className="text-body-small text-destructive">
                  {t('admin.inventory.error.load')}
                </p>
              ) : rows.length === 0 ? (
                <p className="text-body-small text-muted-foreground">
                  {stock.isFetching ? t('common.loading') : t('admin.inventory.transfer.noItems')}
                </p>
              ) : (
                <Table label={t('admin.inventory.transfer.items')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('admin.inventory.transfer.product')}</TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.transfer.atSource')}
                      </TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.transfer.atDestination')}
                      </TableHead>
                      <TableHead className="text-end">
                        {t('admin.inventory.transfer.quantity')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row) => {
                      const name = [row.variant.productTitle, ...row.variant.optionValues].join(
                        ' / ',
                      );
                      const quantity = normalizeTransferQuantity(
                        quantities[row.variant.id] ?? 0,
                        row.atSource,
                      );
                      const setQuantity = (value: number) => {
                        setQuantities((current) => ({
                          ...current,
                          [row.variant.id]: normalizeTransferQuantity(value, row.atSource),
                        }));
                      };
                      return (
                        <TableRow key={row.variant.id}>
                          <TableCell>
                            <span className="flex flex-col">
                              <bdi>{row.variant.productTitle}</bdi>
                              <span className="text-body-small text-muted-foreground">
                                {row.toVariantId
                                  ? [row.variant.optionValues.join(' / '), row.variant.sku]
                                      .filter(Boolean)
                                      .join(' · ')
                                  : t('admin.inventory.transfer.noMatch')}
                              </span>
                            </span>
                          </TableCell>
                          <TableCell className="text-end tabular-nums">
                            {formatNumber(locale, row.atSource)}
                          </TableCell>
                          <TableCell className="text-end tabular-nums">
                            {formatNumber(locale, row.atDestination)}
                          </TableCell>
                          <TableCell>
                            <span className="flex items-center justify-end gap-1">
                              <IconButton
                                icon="minus"
                                variant="ghost"
                                disabled={!row.toVariantId || quantity === 0}
                                label={t('admin.inventory.transfer.less', { name })}
                                onClick={() => {
                                  setQuantity(quantity - 1);
                                }}
                              />
                              <Input
                                className="w-16 text-center"
                                inputMode="numeric"
                                dir="ltr"
                                aria-label={t('admin.inventory.transfer.quantityOf', { name })}
                                disabled={!row.toVariantId}
                                value={String(quantity)}
                                onChange={(event) => {
                                  setQuantity(Number(event.target.value.replace(/\D/gu, '')));
                                }}
                              />
                              <IconButton
                                icon="plus"
                                variant="ghost"
                                disabled={!row.toVariantId || quantity >= row.atSource}
                                label={t('admin.inventory.transfer.more', { name })}
                                onClick={() => {
                                  setQuantity(quantity + 1);
                                }}
                              />
                            </span>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          {!sameLocation && (
            <Card>
              <CardHeader title={t('admin.inventory.transfer.shipping')} />
              <CardContent className="flex flex-col gap-4">
                <FormField label={t('admin.inventory.transfer.carrier')}>
                  <Input
                    value={shipping.carrier}
                    dir="auto"
                    onChange={(event) => {
                      setShipping({ ...shipping, carrier: event.target.value });
                    }}
                  />
                </FormField>
                <FormField label={t('admin.inventory.transfer.tracking')}>
                  <Input
                    value={shipping.trackingNumber}
                    dir="ltr"
                    onChange={(event) => {
                      setShipping({ ...shipping, trackingNumber: event.target.value });
                    }}
                  />
                </FormField>
                <FormField label={t('admin.inventory.transfer.expected')}>
                  <Input
                    type="date"
                    value={shipping.expectedOn}
                    onChange={(event) => {
                      setShipping({ ...shipping, expectedOn: event.target.value });
                    }}
                  />
                </FormField>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader title={t('admin.inventory.transfer.summary')} />
            <CardContent className="flex flex-col gap-3 text-body-default">
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">
                  {t('admin.inventory.transfer.summaryItems')}
                </span>
                <span className="tabular-nums">
                  {t('admin.inventory.transfer.summaryCount', { skus: picked.length, units })}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">
                  {t('admin.inventory.transfer.summaryStatus')}
                </span>
                <Badge variant="outline">{t('admin.inventory.status.draft')}</Badge>
              </div>
              <p className="text-body-small text-muted-foreground">
                {t('admin.inventory.transfer.summaryNote')}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}
