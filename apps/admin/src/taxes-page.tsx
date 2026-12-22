/**
 * The taxes screen (Figma 43, P4-03d): the store's tax regions (a tax per country, collected
 * only with a registration number), added and edited in a dialog, and how the tax is
 * calculated (prices including it, tax on shipping), saved at once. Overrides, duties, the tax
 * report and e-invoicing come later (P4-03 §1). Those who may only view see it all without the
 * actions.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { parsePercentToBasisPoints } from '@zkzok/core/checkout/tax-rules';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { MARKET_COUNTRY_CODES } from '@zkzok/core/stores/catalog';
import { formatNumber, formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  FormField,
  IconButton,
  Input,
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
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import { loadSalesCatalog, type SalesCatalog } from './messages.ts';
import { ConfirmDialog, EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';
import { StoreSettingsLayout } from './store-settings-nav.tsx';
import {
  buildStoreTaxesQueryKey,
  requestStoreTaxes,
  submitTaxRegion,
  submitTaxRegionDeletion,
  submitTaxSettings,
  type StoreTaxesRecord,
  type TaxRegionRecord,
  type TaxSettingsInput,
} from './taxes-api.ts';

/** The dialog open on the page: a new region, or one to edit. */
type RegionEditing = { readonly region: TaxRegionRecord | null } | null;

/** A refused field of the region dialog. */
type TaxRegionField = 'country' | 'taxName' | 'rate' | 'registrationNumber';

/** The status badges' variants. */
const STATUS_VARIANTS = {
  collecting: 'success',
  needsRegistration: 'outline',
  noTax: 'secondary',
} as const;

/**
 * Writes a rate in basis points as a percent ("16%", "7.75%").
 *
 * @param locale - The admin's language.
 * @param basisPoints - The rate.
 * @returns The percent.
 */
export function formatTaxRate(locale: SupportedLocale, basisPoints: number): string {
  return formatNumber(locale, basisPoints / 10_000, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
}

/**
 * Screen 43 with its messages.
 *
 * @returns The page.
 */
export function TaxesPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadSalesCatalog}>
      <TaxSettingsScreen />
    </I18nScope>
  );
}

/**
 * The taxes page.
 *
 * @returns The page.
 */
function TaxSettingsScreen(): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<RegionEditing>(null);
  const [deleting, setDeleting] = useState<TaxRegionRecord | null>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const key = buildStoreTaxesQueryKey(storeId);
  const taxes = useQuery({ queryKey: key, queryFn: () => requestStoreTaxes(storeId) });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  const remove = useMutation({
    mutationFn: (region: TaxRegionRecord) => submitTaxRegionDeletion(storeId, region.id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: key });
      showToast({ variant: 'success', title: t('sales.taxes.deleted') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });
  const settings = useMutation({
    mutationFn: (input: TaxSettingsInput) => submitTaxSettings(storeId, input),
    onSuccess: (saved) => {
      queryClient.setQueryData<StoreTaxesRecord>(key, (current) =>
        current ? { ...current, storeTaxSettings: saved } : current,
      );
      showToast({ variant: 'success', title: t('sales.taxes.calculation.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('sales.error.save') });
    },
  });

  if (!taxes.data || !store.data) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(taxes.error) || store.data === null}
          errorTitle={t('sales.error.load')}
        />
      </StoreSettingsLayout>
    );
  }
  const regions = taxes.data.storeTaxRegions;
  const calculation = taxes.data.storeTaxSettings;
  const firstTax = regions.find((region) => region.status === 'collecting')?.taxName;

  return (
    <StoreSettingsLayout storeId={storeId}>
      <header className="flex flex-col gap-1">
        <h1 className="text-heading-h3">{t('sales.taxes.title')}</h1>
        <p className="text-body-default text-muted-foreground">
          {t('sales.taxes.description', { store: store.data.name })}
        </p>
      </header>
      {!canEdit && <Alert variant="info" title={t('sales.readOnly')} />}

      <Card>
        <CardHeader
          title={t('sales.taxes.regions.title')}
          description={t('sales.taxes.regions.description')}
        />
        <CardContent className="flex flex-col gap-4">
          {regions.length === 0 ? (
            <EmptyState
              icon="percent"
              title={t('sales.taxes.empty.title')}
              description={t('sales.taxes.empty.body')}
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('sales.taxes.table.region')}</TableHead>
                  <TableHead>{t('sales.taxes.table.tax')}</TableHead>
                  <TableHead className="text-end">{t('sales.taxes.table.rate')}</TableHead>
                  <TableHead>{t('sales.taxes.table.registration')}</TableHead>
                  <TableHead>{t('sales.taxes.table.status')}</TableHead>
                  {canEdit && (
                    <TableHead>
                      <span className="sr-only">{t('sales.taxes.editRegion')}</span>
                    </TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {regions.map((region) => {
                  const name = formatRegionName(locale, region.country);
                  return (
                    <TableRow key={region.id}>
                      <TableCell className="text-body-semibold">{name}</TableCell>
                      <TableCell>{region.rateBasisPoints === 0 ? '—' : region.taxName}</TableCell>
                      <TableCell className="text-end">
                        {formatTaxRate(locale, region.rateBasisPoints)}
                      </TableCell>
                      <TableCell dir="auto">
                        {region.registrationNumber ??
                          (region.rateBasisPoints === 0 ? '—' : t('sales.taxes.notRegistered'))}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_VARIANTS[region.status]}>
                          {t(`sales.taxes.status.${region.status}`)}
                        </Badge>
                      </TableCell>
                      {canEdit && (
                        <TableCell className="w-10">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <IconButton
                                icon="more"
                                variant="ghost"
                                label={t('sales.taxes.table.actions', { name })}
                              />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                icon="pencil"
                                onSelect={() => {
                                  setEditing({ region });
                                }}
                              >
                                {t('sales.taxes.editRegion')}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                icon="trash"
                                onSelect={() => {
                                  setDeleting(region);
                                }}
                              >
                                {t('sales.taxes.deleteRegion')}
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
          {canEdit && regions.length < MARKET_COUNTRY_CODES.length && (
            <div>
              <Button
                variant="outline"
                icon="plus"
                onClick={() => {
                  setEditing({ region: null });
                }}
              >
                {t('sales.taxes.addRegion')}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader title={t('sales.taxes.calculation.title')} />
        <CardContent className="flex flex-col gap-4">
          <Checkbox
            label={
              <span className="flex flex-col">
                <span>{t('sales.taxes.calculation.pricesIncludeTax')}</span>
                <span className="text-body-small text-muted-foreground">
                  {t('sales.taxes.calculation.pricesIncludeTaxHint', {
                    tax: firstTax ?? t('sales.taxes.calculation.defaultTax'),
                  })}
                </span>
              </span>
            }
            checked={calculation.pricesIncludeTax}
            disabled={!canEdit || settings.isPending}
            onCheckedChange={(checked) => {
              settings.mutate({ pricesIncludeTax: checked === true });
            }}
          />
          <Checkbox
            label={t('sales.taxes.calculation.chargeTaxOnShipping')}
            checked={calculation.chargeTaxOnShipping}
            disabled={!canEdit || settings.isPending}
            onCheckedChange={(checked) => {
              settings.mutate({ chargeTaxOnShipping: checked === true });
            }}
          />
        </CardContent>
      </Card>

      {editing && (
        <TaxRegionDialog
          storeId={storeId}
          region={editing.region}
          takenCountries={regions
            .filter((region) => region.id !== editing.region?.id)
            .map((region) => region.country)}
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
        title={t('sales.taxes.delete.title', {
          name: deleting ? formatRegionName(locale, deleting.country) : '',
        })}
        description={t('sales.taxes.delete.body')}
        confirmLabel={t('sales.taxes.delete.confirm')}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </StoreSettingsLayout>
  );
}

/**
 * The tax region dialog: the country (one the store has no region in yet), the tax's name,
 * its rate in percent, and the registration number.
 *
 * @param props - The store, the region, the countries already taken, and closing.
 * @param props.storeId - The store.
 * @param props.region - The region, or `null` for a new one.
 * @param props.takenCountries - The countries other regions have.
 * @param props.onClose - Closes the dialog.
 * @returns The dialog.
 */
function TaxRegionDialog({
  storeId,
  region,
  takenCountries,
  onClose,
}: {
  readonly storeId: string;
  readonly region: TaxRegionRecord | null;
  readonly takenCountries: readonly string[];
  readonly onClose: () => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const countries = MARKET_COUNTRY_CODES.filter((code) => !takenCountries.includes(code));
  const [country, setCountry] = useState(region?.country ?? countries[0] ?? '');
  const [taxName, setTaxName] = useState(region?.taxName ?? '');
  const [rate, setRate] = useState(region ? String(region.rateBasisPoints / 100) : '');
  const [registrationNumber, setRegistrationNumber] = useState(region?.registrationNumber ?? '');
  const [refused, setRefused] = useState<TaxRegionField | null>(null);
  const save = useMutation({
    mutationFn: (rateBasisPoints: number) =>
      submitTaxRegion(storeId, region?.id ?? null, {
        country,
        taxName,
        rateBasisPoints,
        registrationNumber: registrationNumber.trim() || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildStoreTaxesQueryKey(storeId) });
      showToast({ variant: 'success', title: t('sales.taxes.saved') });
      onClose();
    },
    onError: (error) => {
      const field =
        error instanceof GraphqlRequestError && error.code === 'VALIDATION' ? error.field : null;
      if (field === 'country' || field === 'taxName' || field === 'registrationNumber') {
        setRefused(field);
      } else if (field === 'rateBasisPoints') {
        setRefused('rate');
      } else {
        showToast({ variant: 'error', title: t('sales.error.save') });
      }
    },
  });
  const submit = () => {
    if (taxName.trim() === '') {
      setRefused('taxName');
      return;
    }
    const basisPoints = parsePercentToBasisPoints(rate);
    if (basisPoints === null) {
      setRefused('rate');
      return;
    }
    setRefused(null);
    save.mutate(basisPoints);
  };
  const readError = (field: TaxRegionField) => {
    if (refused !== field) return undefined;
    if (field === 'rate') return t('sales.taxes.error.rate');
    if (field === 'country') return t('sales.taxes.error.country');
    return t(
      field === 'taxName' && taxName.trim() === ''
        ? 'sales.taxes.error.required'
        : 'sales.taxes.error.invalid',
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        title={
          region
            ? t('sales.taxes.dialog.editTitle', { name: formatRegionName(locale, region.country) })
            : t('sales.taxes.dialog.newTitle')
        }
        description={t('sales.taxes.dialog.description')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('sales.taxes.dialog.cancel')}
            </Button>
            <Button type="submit" form="tax-region" disabled={save.isPending}>
              {t('sales.taxes.dialog.save')}
            </Button>
          </>
        }
      >
        <form
          id="tax-region"
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField label={t('sales.taxes.dialog.country')} error={readError('country')}>
            <FilterSelect
              label={t('sales.taxes.dialog.country')}
              value={country}
              options={countries.map((code) => [code, formatRegionName(locale, code)] as const)}
              onChange={setCountry}
            />
          </FormField>
          <FormField
            label={t('sales.taxes.dialog.taxName')}
            helper={t('sales.taxes.dialog.taxNameHelp')}
            error={readError('taxName')}
          >
            <Input
              value={taxName}
              maxLength={20}
              onChange={(event) => {
                setTaxName(event.target.value);
              }}
            />
          </FormField>
          <FormField label={t('sales.taxes.dialog.rate')} error={readError('rate')}>
            <Input
              inputMode="decimal"
              dir="ltr"
              value={rate}
              onChange={(event) => {
                setRate(event.target.value);
              }}
            />
          </FormField>
          <FormField
            label={t('sales.taxes.dialog.registration')}
            error={readError('registrationNumber')}
          >
            <Input
              value={registrationNumber}
              dir="ltr"
              maxLength={40}
              autoComplete="off"
              onChange={(event) => {
                setRegistrationNumber(event.target.value);
              }}
            />
          </FormField>
        </form>
      </DialogContent>
    </Dialog>
  );
}
