/**
 * The shipping screen (Figma 42, P4-03c): the store's general shipping profile (the locations
 * it ships from and its zones with their rates, edited in the zone dialog, 121), and each
 * zone's delivery days and cash on delivery, switched on and off at once. Package sizes,
 * carriers and local pickup come later (phases 5 and 7). Those who may only view see it all
 * without the actions.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { listCountryRegions, readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Icon,
  IconButton,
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
import { buildProductQueryKey } from './catalog-shared.tsx';
import { fetchStoreLocationList } from './inventory-api.ts';
import { loadSalesCatalog, type SalesCatalog } from './messages.ts';
import { ConfirmDialog, EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './store-route.ts';
import {
  buildShippingZonesQueryKey,
  submitShippingZoneDeletion,
  requestShippingZones,
  submitShippingZoneCod,
  type ShippingRateRecord,
  type ShippingZoneRecord,
} from './shipping-api.ts';
import { calculateZoneDeliveryDays } from './shipping-form.ts';
import { ShippingCarriersCard, ShippingPackagesCard } from './shipping-carriers.tsx';
import { ShippingZoneDialog } from './shipping-zone-dialog.tsx';
import { StoreSettingsLayout } from './store-settings-nav.tsx';

/** The section's translate function. */
type Translate = ReturnType<typeof useI18n<SalesCatalog>>['t'];

/** The dialog open on the page: a new zone, or one to edit. */
type ZoneEditing = { readonly zone: ShippingZoneRecord | null } | null;

/**
 * Describes where a zone ships: every other country; a country with all or some of its
 * governorates; or the count of its countries.
 *
 * @param t - The messages.
 * @param locale - The admin's language.
 * @param zone - The zone.
 * @returns The text under the zone's name.
 */
export function describeZoneDestinations(
  t: Translate,
  locale: SupportedLocale,
  zone: Pick<ShippingZoneRecord, 'countries' | 'regions' | 'restOfWorld'>,
): string {
  if (zone.restOfWorld) return t('sales.shipping.zone.restOfWorld');
  const [country] = zone.countries;
  if (zone.countries.length === 1 && country) {
    const all = listCountryRegions(country).length;
    if (all === 0) return formatRegionName(locale, country);
    return zone.regions.length > 0
      ? t('sales.shipping.zone.regions', {
          country: formatRegionName(locale, country),
          count: zone.regions.length,
        })
      : t('sales.shipping.zone.allRegions', {
          country: formatRegionName(locale, country),
          count: all,
        });
  }
  if (zone.countries.length <= 3) {
    return zone.countries
      .map((code) => formatRegionName(locale, code))
      .join(locale === 'ar' ? '، ' : ', ');
  }
  return t('sales.shipping.zone.countries', { count: zone.countries.length });
}

/**
 * Describes a rate's name with its delivery days ("Standard · 2–3 days", "Express · next day").
 *
 * @param t - The messages.
 * @param rate - The rate.
 * @returns The text.
 */
export function describeRateName(
  t: Translate,
  rate: Pick<ShippingRateRecord, 'name' | 'minDays' | 'maxDays'>,
): string {
  const min = rate.minDays ?? rate.maxDays;
  const max = rate.maxDays ?? rate.minDays;
  if (min === null || max === null) return rate.name;
  return min === max
    ? t('sales.shipping.rate.day', { name: rate.name, days: min })
    : t('sales.shipping.rate.days', { name: rate.name, min, max });
}

/**
 * Describes a rate's condition: the governorates it is limited to and the order's price.
 *
 * @param t - The messages.
 * @param locale - The admin's language.
 * @param rate - The rate.
 * @param currency - The store's currency.
 * @returns The text, or a dash without a condition.
 */
export function describeRateCondition(
  t: Translate,
  locale: SupportedLocale,
  rate: Pick<ShippingRateRecord, 'regions' | 'minSubtotal' | 'maxSubtotal'>,
  currency: StoreCurrency,
): string {
  const parts: string[] = [];
  if (rate.regions.length > 0) {
    const names = rate.regions.map((code) => readRegionName(code, locale) ?? code);
    parts.push(
      t('sales.shipping.condition.only', { regions: names.join(locale === 'ar' ? '، ' : ', ') }),
    );
  }
  const formatAmount = (minor: number) => formatMinorAmount(locale, minor, currency);
  const { minSubtotal: min, maxSubtotal: max } = rate;
  if (min != null && max != null) {
    parts.push(
      t('sales.shipping.condition.between', { min: formatAmount(min), max: formatAmount(max) }),
    );
  } else if (min != null) {
    parts.push(t('sales.shipping.condition.over', { amount: formatAmount(min) }));
  } else if (max != null) {
    parts.push(t('sales.shipping.condition.under', { amount: formatAmount(max) }));
  }
  return parts.length > 0 ? parts.join(' · ') : t('sales.shipping.condition.none');
}

/**
 * Screen 42 with its messages.
 *
 * @returns The page.
 */
export function ShippingPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadSalesCatalog}>
      <ShippingSettings />
    </I18nScope>
  );
}

/**
 * The shipping page.
 *
 * @returns The page.
 */
function ShippingSettings(): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<ZoneEditing>(null);
  const [deleting, setDeleting] = useState<ShippingZoneRecord | null>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildShippingZonesQueryKey(storeId);
  const zones = useQuery({ queryKey: key, queryFn: () => requestShippingZones(storeId) });
  const locations = useQuery({
    queryKey: ['storeLocations', storeId],
    queryFn: () => fetchStoreLocationList(storeId),
    retry: false,
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const remove = useMutation({
    mutationFn: (zone: ShippingZoneRecord) => submitShippingZoneDeletion(storeId, zone.id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: key });
      showToast({ variant: 'success', title: t('sales.shipping.deleted') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });
  const cod = useMutation({
    mutationFn: ({ zone, codEnabled }: { zone: ShippingZoneRecord; codEnabled: boolean }) =>
      submitShippingZoneCod(storeId, zone.id, { codEnabled, codFee: zone.codFee }),
    onSuccess: (saved) => {
      queryClient.setQueryData<ShippingZoneRecord[]>(key, (current) =>
        current?.map((zone) => (zone.id === saved.id ? saved : zone)),
      );
      showToast({ variant: 'success', title: t('sales.shipping.cod.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });

  if (!zones.data || !store.data?.defaultCurrency) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(zones.error) || store.data === null}
          errorTitle={t('sales.error.load')}
        />
      </StoreSettingsLayout>
    );
  }
  const currency = store.data.defaultCurrency;
  const shipsFrom = (locations.data?.storeLocations ?? []).filter(
    (location) => location.fulfilsOnline && !location.archived,
  );

  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('sales.shipping.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('sales.shipping.description', { store: store.data.name })}
        </p>
      </header>
      {!canEdit && <Alert variant="info" title={t('sales.readOnly')} />}

      <Card>
        <CardHeader
          title={t('sales.shipping.profile.title')}
          description={t('sales.shipping.profile.description', { count: shipsFrom.length })}
        >
          <Badge variant="secondary" className="self-start">
            {t('sales.shipping.profile.default')}
          </Badge>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {shipsFrom.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-body-small">
              <span className="text-muted-foreground">{t('sales.shipping.shipsFrom')}</span>
              {shipsFrom.map((location) => (
                <Badge key={location.locationId} variant="outline">
                  <Icon name="warehouse" size={12} />
                  {location.name}
                </Badge>
              ))}
            </div>
          )}
          {zones.data.length === 0 ? (
            <EmptyState
              icon="truck"
              title={t('sales.shipping.empty.title')}
              description={t('sales.shipping.empty.body')}
            />
          ) : (
            <ZonesTable
              zones={zones.data}
              currency={currency}
              locale={locale}
              canEdit={canEdit}
              onEdit={(zone) => {
                setEditing({ zone });
              }}
              onDelete={setDeleting}
            />
          )}
          {canEdit && (
            <div>
              <Button
                variant="outline"
                icon="plus"
                onClick={() => {
                  setEditing({ zone: null });
                }}
              >
                {t('sales.shipping.addZone')}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {zones.data.length > 0 && (
        <Card>
          <CardHeader
            title={t('sales.shipping.cod.title')}
            description={t('sales.shipping.cod.description')}
          />
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('sales.shipping.cod.zone')}</TableHead>
                  <TableHead>{t('sales.shipping.cod.delivery')}</TableHead>
                  <TableHead>{t('sales.shipping.cod.cod')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {zones.data.map((zone) => {
                  const days = calculateZoneDeliveryDays(zone.rates);
                  return (
                    <TableRow key={zone.id}>
                      <TableCell>{zone.name}</TableCell>
                      <TableCell>
                        {days
                          ? t('sales.shipping.cod.days', days)
                          : t('sales.shipping.condition.none')}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Switch
                            aria-label={`${t('sales.shipping.cod.cod')} · ${zone.name}`}
                            checked={zone.codEnabled}
                            disabled={!canEdit || cod.isPending}
                            onCheckedChange={(codEnabled) => {
                              cod.mutate({ zone, codEnabled });
                            }}
                          />
                          <span className="text-body-small text-muted-foreground">
                            {zone.codEnabled
                              ? `+${formatMinorAmount(locale, zone.codFee, currency)}`
                              : t('sales.shipping.cod.off')}
                          </span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* The boxes and the shipping apps (P5-08). */}
      <ShippingPackagesCard storeId={storeId} canEdit={canEdit} />
      <ShippingCarriersCard storeId={storeId} />

      {editing && (
        <ShippingZoneDialog
          storeId={storeId}
          zone={editing.zone}
          currency={currency}
          restTaken={zones.data.some((zone) => zone.restOfWorld && zone.id !== editing.zone?.id)}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('sales.shipping.delete.title', { name: deleting?.name ?? '' })}
        description={t('sales.shipping.delete.body')}
        confirmLabel={t('sales.shipping.delete.confirm')}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </StoreSettingsLayout>
  );
}

/**
 * The zones table: a row per rate, the zone's name and destinations on its first.
 *
 * @param props - The zones, the currency and language, whether the person may edit, and the
 *   row actions.
 * @param props.zones - The zones.
 * @param props.currency - The store's currency.
 * @param props.locale - The admin's language.
 * @param props.canEdit - Whether the person may change them.
 * @param props.onEdit - Opens a zone's editor.
 * @param props.onDelete - Asks to delete a zone.
 * @returns The table.
 */
function ZonesTable({
  zones,
  currency,
  locale,
  canEdit,
  onEdit,
  onDelete,
}: {
  readonly zones: readonly ShippingZoneRecord[];
  readonly currency: StoreCurrency;
  readonly locale: SupportedLocale;
  readonly canEdit: boolean;
  readonly onEdit: (zone: ShippingZoneRecord) => void;
  readonly onDelete: (zone: ShippingZoneRecord) => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('sales.shipping.table.zone')}</TableHead>
          <TableHead>{t('sales.shipping.table.rate')}</TableHead>
          <TableHead>{t('sales.shipping.table.condition')}</TableHead>
          <TableHead className="text-end">{t('sales.shipping.table.price')}</TableHead>
          {canEdit && (
            <TableHead>
              <span className="sr-only">{t('sales.shipping.editZone')}</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {zones.flatMap((zone) =>
          zone.rates.map((rate, index) => (
            <TableRow key={rate.id}>
              <TableCell>
                {index === 0 && (
                  <div className="flex flex-col">
                    <span className="text-body-semibold">{zone.name}</span>
                    <span className="text-body-small text-muted-foreground">
                      {describeZoneDestinations(t, locale, zone)}
                    </span>
                  </div>
                )}
              </TableCell>
              <TableCell>{describeRateName(t, rate)}</TableCell>
              <TableCell>
                {rate.carrier
                  ? t('sales.shipping.condition.atCheckout')
                  : describeRateCondition(t, locale, rate, currency)}
              </TableCell>
              <TableCell className="text-end">
                {rate.carrier ? (
                  <Badge variant="info">{t('sales.shipping.rate.live')}</Badge>
                ) : rate.price === 0 ? (
                  <Badge variant="success">{t('sales.shipping.free')}</Badge>
                ) : (
                  formatMinorAmount(locale, rate.price, currency)
                )}
              </TableCell>
              {canEdit && (
                <TableCell className="w-10">
                  {index === 0 && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          icon="more"
                          variant="ghost"
                          label={t('sales.shipping.table.actions', { name: zone.name })}
                        />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          icon="pencil"
                          onSelect={() => {
                            onEdit(zone);
                          }}
                        >
                          {t('sales.shipping.editZone')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          icon="trash"
                          onSelect={() => {
                            onDelete(zone);
                          }}
                        >
                          {t('sales.shipping.deleteZone')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </TableCell>
              )}
            </TableRow>
          )),
        )}
      </TableBody>
    </Table>
  );
}
