/**
 * Pieces the inventory screens share (P2-07, screens 11, 44, 87, 88): their messages, the
 * account and stores they work in, query keys, a location's type badge and place, and the
 * dialog that adds or edits a location.
 * @module admin
 */
import { LOCATION_KINDS, INVENTORY_LIMITS, type StockStatus } from '@zkzok/core/inventory/rules';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { MARKET_COUNTRY_CODES, type MarketCountry } from '@zkzok/core/stores/catalog';
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import { Badge, Button, Dialog, DialogContent, FormField, Input } from '@zkzok/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { FilterSelect } from './filter-select.tsx';
import { useAccountStores } from './hub-parts.tsx';
import {
  convertLocationFormToInput,
  convertLocationToForm,
  createEmptyLocationForm,
  type LocationForm,
  type LocationFormError,
} from './inventory-form.ts';
import type { LocationInput, LocationRecord } from './inventory-api.ts';
import { loadInventoryCatalog, type InventoryCatalog } from './messages.ts';

/** The inventory translator. */
export type InventoryTranslate = ReturnType<typeof useI18n<InventoryCatalog>>['t'];

/**
 * Gives the inventory screens their messages, loaded with their routes.
 *
 * @param props - The screen.
 * @param props.children - The screen.
 * @returns The scoped screen.
 * @see loadInventoryCatalog - what it loads.
 */
export function InventoryMessages({
  children,
}: {
  readonly children: ReactNode;
}): React.JSX.Element {
  return <I18nScope loadCatalog={loadInventoryCatalog}>{children}</I18nScope>;
}

/** The account the warehouse screens work in, its stores, and what the person may do. */
export interface InventoryAccount {
  readonly accountId: string;
  readonly stores: ReturnType<typeof useAccountStores>['stores'];
  /** The account's main country (its first store's), for new locations. */
  readonly country: MarketCountry;
  readonly canEdit: boolean;
  readonly isPending: boolean;
  /** A store's name by id (its id when not among the person's stores). */
  readonly readStoreName: (storeId: string) => string;
}

/**
 * Reads the account the warehouse screens work in.
 *
 * @returns The account, its stores and the person's warehouse access.
 */
export function useInventoryAccount(): InventoryAccount {
  const { account, stores, isPending } = useAccountStores();
  return {
    accountId: account?.id ?? '',
    stores,
    country: stores[0]?.country ?? 'JO',
    canEdit: hasAccess(
      account?.permissions.find((row) => row.area === 'warehouses'),
      'edit',
    ),
    isPending,
    readStoreName: (storeId) => stores.find((store) => store.id === storeId)?.name ?? storeId,
  };
}

/**
 * Where a location is: "Amman · Jordan", or the country alone.
 *
 * @param t - The translator.
 * @param locale - The admin's language.
 * @param location - Its city and country.
 * @returns The place.
 */
export function formatLocationPlace(
  t: InventoryTranslate,
  locale: SupportedLocale,
  location: { readonly city: string | null; readonly country: MarketCountry },
): string {
  const country = formatRegionName(locale, location.country);
  return location.city ? t('admin.inventory.place', { city: location.city, country }) : country;
}

/**
 * A location's type as a small badge: Own, Retail or 3PL (screen 11).
 *
 * @param props - The location.
 * @param props.kind - Its kind.
 * @returns The badge.
 */
export function LocationKindBadge({
  kind,
}: {
  readonly kind: LocationRecord['kind'];
}): React.JSX.Element {
  const { t } = useI18n<InventoryCatalog>();
  return <Badge variant="outline">{t(`admin.inventory.kindShort.${kind}`)}</Badge>;
}

/** Props of `LocationDialog`. */
export interface LocationDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** The location to edit, or `null` for a new one. */
  readonly location: LocationRecord | null;
  /** The country a new location starts in. */
  readonly country: MarketCountry;
  readonly pending: boolean;
  readonly onSave: (input: LocationInput) => void;
}

/**
 * The dialog that adds or edits a location: name, type, operator (third parties), address,
 * country, phone and capacity.
 *
 * @param props - Open state, title, the location, and how to save.
 * @returns The dialog.
 * @see convertLocationFormToInput - its checks.
 */
export function LocationDialog({
  open,
  onOpenChange,
  title,
  location,
  country,
  pending,
  onSave,
}: LocationDialogProps): React.JSX.Element {
  const { t, locale } = useI18n<InventoryCatalog>();
  const [form, setForm] = useState<LocationForm>(() => createEmptyLocationForm(country));
  const [errors, setErrors] = useState<Readonly<Record<string, LocationFormError>>>({});
  useEffect(() => {
    if (!open) return;
    setForm(location ? convertLocationToForm(location) : createEmptyLocationForm(country));
    setErrors({});
  }, [open, location, country]);
  const update = (change: Partial<LocationForm>): void => {
    setForm((current) => ({ ...current, ...change }));
  };
  const describeError = (field: string): string | undefined => {
    const error = errors[field];
    return error ? t(`admin.inventory.location.${error}`) : undefined;
  };
  const submit = (): void => {
    const result = convertLocationFormToInput(form);
    if ('errors' in result) {
      setErrors(result.errors);
      return;
    }
    onSave(result.input);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={title}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button type="button" disabled={pending} onClick={submit}>
              {t('admin.inventory.location.save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <FormField label={t('admin.inventory.location.name')} error={describeError('name')}>
            <Input
              value={form.name}
              dir="auto"
              maxLength={INVENTORY_LIMITS.nameLength}
              onChange={(event) => {
                update({ name: event.target.value });
              }}
            />
          </FormField>
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{t('admin.inventory.location.kind')}</span>
            <FilterSelect
              className="w-full"
              label={t('admin.inventory.location.kind')}
              value={form.kind}
              options={LOCATION_KINDS.map((kind): [string, string] => [
                kind,
                t(`admin.inventory.kind.${kind}`),
              ])}
              onChange={(kind) => {
                update({ kind: kind as LocationForm['kind'] });
              }}
            />
          </div>
          {form.kind === 'third_party' && (
            <FormField label={t('admin.inventory.location.operator')}>
              <Input
                value={form.operatorName}
                dir="auto"
                maxLength={INVENTORY_LIMITS.nameLength}
                onChange={(event) => {
                  update({ operatorName: event.target.value });
                }}
              />
            </FormField>
          )}
          <FormField label={t('admin.inventory.location.address')}>
            <Input
              value={form.addressLine}
              dir="auto"
              maxLength={INVENTORY_LIMITS.addressLength}
              onChange={(event) => {
                update({ addressLine: event.target.value });
              }}
            />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('admin.inventory.location.city')}>
              <Input
                value={form.city}
                dir="auto"
                maxLength={INVENTORY_LIMITS.nameLength}
                onChange={(event) => {
                  update({ city: event.target.value });
                }}
              />
            </FormField>
            <div className="flex flex-col gap-2">
              <span className="text-label-default">{t('admin.inventory.location.country')}</span>
              <FilterSelect
                className="w-full"
                label={t('admin.inventory.location.country')}
                value={form.country}
                options={MARKET_COUNTRY_CODES.map((code): [string, string] => [
                  code,
                  formatRegionName(locale, code),
                ])}
                onChange={(code) => {
                  update({ country: code as MarketCountry });
                }}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('admin.inventory.location.phone')}>
              <Input
                type="tel"
                dir="ltr"
                value={form.phone}
                onChange={(event) => {
                  update({ phone: event.target.value });
                }}
              />
            </FormField>
            <FormField
              label={t('admin.inventory.location.capacity')}
              helper={t('admin.inventory.location.capacityHelp')}
              error={describeError('capacityUnits')}
            >
              <Input
                inputMode="numeric"
                dir="ltr"
                value={form.capacityUnits}
                onChange={(event) => {
                  update({ capacityUnits: event.target.value });
                }}
              />
            </FormField>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What {@link PickOneDialog} shows and does. */
export interface PickOneDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: string;
  /** The label above the select (also its accessible name). */
  readonly label: string;
  /** Shown instead of the select when there is nothing to pick. */
  readonly emptyText: string;
  readonly options: readonly (readonly [string, string])[];
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly pending: boolean;
  readonly onConfirm: (value: string) => void;
}

/**
 * A dialog that picks one item from a list and confirms it, as the warehouse page links a
 * store (87) and the store's locations link a shared warehouse (44).
 *
 * @param props - See {@link PickOneDialogProps}.
 * @returns The dialog.
 * @see FilterSelect - the select inside.
 */
export function PickOneDialog(props: PickOneDialogProps): ReactNode {
  const { t } = useI18n<InventoryCatalog>();
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        title={props.title}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                props.onOpenChange(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              disabled={!props.value || props.pending}
              onClick={() => {
                props.onConfirm(props.value);
              }}
            >
              {t('admin.inventory.linked.confirm')}
            </Button>
          </>
        }
      >
        {props.options.length === 0 ? (
          <p className="text-body-default text-muted-foreground">{props.emptyText}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <span className="text-label-default">{props.label}</span>
            <FilterSelect
              className="w-full"
              label={props.label}
              value={props.value}
              options={props.options.map(([id, name]): [string, string] => [id, name])}
              onChange={props.onChange}
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The badge of each stock status. */
const STOCK_STATUS_BADGES = {
  in: 'success',
  low: 'warning',
  out: 'destructive',
  untracked: 'secondary',
} as const satisfies Record<StockStatus, 'success' | 'warning' | 'destructive' | 'secondary'>;

/**
 * A variant's stock status as a badge: in stock, low, out, or not tracked.
 *
 * @param props - The status.
 * @param props.status - The status.
 * @returns The badge.
 * @see calculateStockStatus - how the status is decided.
 */
export function StockStatusBadge({ status }: { readonly status: StockStatus }): ReactNode {
  const { t } = useI18n<InventoryCatalog>();
  return (
    <Badge variant={STOCK_STATUS_BADGES[status]}>
      {t(`admin.inventory.levels.statuses.${status}`)}
    </Badge>
  );
}
