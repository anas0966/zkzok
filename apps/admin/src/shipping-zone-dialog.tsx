/**
 * The shipping zone editor (Figma 121, P4-03c): the zone's name, its countries and
 * governorates (or every other country), cash on delivery there, and its rates, one edited at a
 * time below the list. The zone saves whole; the server's refusals name their field.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MARKET_COUNTRY_CODES, type StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { listCountryRegions, readRegionName } from '@zkzok/core/stores/regions';
import { formatRegionName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  FormField,
  IconButton,
  Input,
  Switch,
  useToast,
} from '@zkzok/ui';
import { useMemo, useState } from 'react';
import { FilterSelect } from './filter-select.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import type { SalesCatalog } from './messages.ts';
import { AmountField } from './product-editor/cards.tsx';
import { parseOptionalAmount } from './product-editor/form.ts';
import {
  buildShippingZonesQueryKey,
  submitShippingZone,
  type ShippingZoneRecord,
  buildStoreCarriersQueryKey,
  requestStoreCarriers,
  type StoreCarrierRecord,
} from './shipping-api.ts';
import {
  convertShippingRateToForm,
  convertShippingZoneFormToInput,
  convertShippingZoneToForm,
  toggleZoneCountry,
  type ShippingFormErrors,
  type ShippingRateForm,
  type ShippingZoneForm,
} from './shipping-form.ts';

/** Props of `ShippingZoneDialog`. */
export interface ShippingZoneDialogProps {
  readonly storeId: string;
  /** The zone, or `null` for a new one. */
  readonly zone: ShippingZoneRecord | null;
  /** Whether another zone already covers every other country. */
  readonly restTaken: boolean;
  readonly currency: StoreCurrency;
  readonly onClose: () => void;
}

/**
 * Reads the refused field of a failed save as the form's errors.
 *
 * @param error - The refusal.
 * @returns The errors, or `null` for a refusal without a field.
 */
function readZoneSaveErrors(error: unknown): ShippingFormErrors | null {
  if (!(error instanceof GraphqlRequestError) || error.code !== 'VALIDATION' || !error.field) {
    return null;
  }
  return { [error.field]: 'invalid' };
}

/**
 * Lists the governorates a zone covers: its chosen ones, or all of a country it covers whole.
 *
 * @param form - The zone's form.
 * @returns The region codes.
 */
function listCoveredRegions(form: ShippingZoneForm): string[] {
  return form.countries.flatMap((country) => {
    const chosen = form.regions.filter((code) => code.startsWith(`${country}-`));
    return chosen.length > 0 ? chosen : listCountryRegions(country).map((region) => region.code);
  });
}

/**
 * The zone editor dialog.
 *
 * @param props - The store, the zone, whether the rest of countries is taken, the currency,
 *   and closing.
 * @returns The dialog.
 */
export function ShippingZoneDialog({
  storeId,
  zone,
  restTaken,
  currency,
  onClose,
}: ShippingZoneDialogProps): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [form, setForm] = useState<ShippingZoneForm>(() =>
    convertShippingZoneToForm(zone, currency, t('sales.shipping.rate.newName')),
  );
  const [selected, setSelected] = useState<string | null>(form.rates[0]?.key ?? null);
  const carriers = useQuery({
    queryKey: buildStoreCarriersQueryKey(storeId),
    queryFn: () => requestStoreCarriers(storeId),
  });
  const [errors, setErrors] = useState<ShippingFormErrors>({});
  const save = useMutation({
    mutationFn: (input: Parameters<typeof submitShippingZone>[2]) =>
      submitShippingZone(storeId, zone?.id ?? null, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildShippingZonesQueryKey(storeId) });
      showToast({ variant: 'success', title: t('sales.shipping.zone.saved') });
      onClose();
    },
    onError: (error) => {
      const refused = readZoneSaveErrors(error);
      if (refused) {
        setErrors(refused);
        selectRefusedRate(refused);
      }
      const limit = error instanceof GraphqlRequestError && error.code === 'LIMIT_REACHED';
      showToast({
        variant: 'error',
        title: t(
          limit
            ? 'sales.shipping.error.limit'
            : refused
              ? 'sales.shipping.error.fixFields'
              : 'sales.error.save',
        ),
      });
    },
  });
  /**
   * Opens the first rate a refusal names, so its error shows.
   *
   * @param refused - The refused fields.
   */
  const selectRefusedRate = (refused: ShippingFormErrors) => {
    const index = Object.keys(refused)
      .map((field) => /^rates\.(\d+)\./u.exec(field)?.[1])
      .find((match) => match !== undefined);
    if (index !== undefined) setSelected(form.rates[Number(index)]?.key ?? null);
  };
  const submit = () => {
    const result = convertShippingZoneFormToInput(form, currency);
    if ('errors' in result) {
      setErrors(result.errors);
      selectRefusedRate(result.errors);
      showToast({ variant: 'error', title: t('sales.shipping.error.fixFields') });
      return;
    }
    setErrors({});
    save.mutate(result.input);
  };
  const updateRate = (key: string, change: Partial<ShippingRateForm>) => {
    setForm({
      ...form,
      rates: form.rates.map((rate) => (rate.key === key ? { ...rate, ...change } : rate)),
    });
  };
  const rateIndex = form.rates.findIndex((rate) => rate.key === selected);
  const rate = form.rates[rateIndex];
  const codFee = formatMinorAmount(
    locale,
    parseOptionalAmount(form.codFee, currency) ?? 0,
    currency,
  );
  const readError = (field: string) => {
    const problem = errors[field];
    if (!problem) return undefined;
    if (field === 'countries' || field === 'regions')
      return t(
        problem === 'required' ? 'sales.shipping.error.required' : 'sales.shipping.error.overlap',
      );
    if (field === 'restOfWorld') return t('sales.shipping.error.restOfWorld');
    if (field === 'rates') return t('sales.shipping.error.rates');
    return t(
      problem === 'required' ? 'sales.shipping.error.required' : 'sales.shipping.error.invalid',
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
          zone
            ? t('sales.shipping.dialog.editTitle', { name: zone.name })
            : t('sales.shipping.dialog.newTitle')
        }
        description={t('sales.shipping.dialog.description')}
        closeLabel={t('common.close')}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              icon="plus"
              disabled={form.rates.length >= 20}
              onClick={() => {
                const added = convertShippingRateToForm(null, currency);
                setForm({ ...form, rates: [...form.rates, added] });
                setSelected(added.key);
              }}
            >
              {t('sales.shipping.dialog.addRate')}
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {t('sales.shipping.dialog.cancel')}
              </Button>
              <Button type="submit" form="shipping-zone" disabled={save.isPending}>
                {t('sales.shipping.dialog.save')}
              </Button>
            </div>
          </div>
        }
      >
        <form
          id="shipping-zone"
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <FormField label={t('sales.shipping.dialog.name')} error={readError('name')}>
            <Input
              value={form.name}
              maxLength={60}
              onChange={(event) => {
                setForm({ ...form, name: event.target.value });
              }}
            />
          </FormField>

          <DestinationsField
            form={form}
            restTaken={restTaken}
            locale={locale}
            error={readError('countries') ?? readError('regions') ?? readError('restOfWorld')}
            onChange={setForm}
          />

          <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
            <Switch
              label={t('sales.shipping.dialog.cod')}
              checked={form.codEnabled}
              onCheckedChange={(codEnabled) => {
                setForm({ ...form, codEnabled });
              }}
            />
            {form.codEnabled && (
              <AmountField
                label={t('sales.shipping.dialog.codFee')}
                value={form.codFee}
                currency={currency}
                readOnly={false}
                error={readError('codFee')}
                onChange={(codFee) => {
                  setForm({ ...form, codFee });
                }}
              />
            )}
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-label-default">{t('sales.shipping.dialog.rates')}</legend>
            {readError('rates') && (
              <p className="text-body-small text-destructive">{readError('rates')}</p>
            )}
            {form.rates.map((item, index) => (
              <RateSummary
                key={item.key}
                rate={item}
                currency={currency}
                selected={item.key === selected}
                refused={Object.keys(errors).some((field) =>
                  field.startsWith(`rates.${String(index)}.`),
                )}
                onSelect={() => {
                  setSelected(item.key);
                }}
                onRemove={
                  form.rates.length > 1
                    ? () => {
                        setForm({
                          ...form,
                          rates: form.rates.filter((other) => other.key !== item.key),
                        });
                        setErrors({});
                        if (selected === item.key) setSelected(null);
                      }
                    : null
                }
              />
            ))}
          </fieldset>

          {rate && (
            <RatePanel
              rate={rate}
              index={rateIndex}
              currency={currency}
              coveredRegions={form.restOfWorld ? [] : listCoveredRegions(form)}
              codFee={form.codEnabled ? codFee : null}
              carriers={carriers.data ?? []}
              readError={readError}
              onChange={(change) => {
                updateRate(rate.key, change);
              }}
            />
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The zone's countries and governorates: every other country, or a searchable list of the
 * platform's countries, each covered whole or by some of its governorates.
 *
 * @param props - The form, whether the rest of countries is taken, the language, the error,
 *   and the change handler.
 * @param props.form - The zone's form.
 * @param props.restTaken - Whether another zone covers every other country.
 * @param props.locale - The admin's language.
 * @param props.error - The field's error, if any.
 * @param props.onChange - Receives the changed form.
 * @returns The field.
 */
function DestinationsField({
  form,
  restTaken,
  locale,
  error,
  onChange,
}: {
  readonly form: ShippingZoneForm;
  readonly restTaken: boolean;
  readonly locale: SupportedLocale;
  readonly error: string | undefined;
  readonly onChange: (form: ShippingZoneForm) => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const [search, setSearch] = useState('');
  const countries = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(locale);
    return MARKET_COUNTRY_CODES.filter(
      (code) =>
        query === '' || formatRegionName(locale, code).toLocaleLowerCase(locale).includes(query),
    );
  }, [search, locale]);
  return (
    <FormField label={t('sales.shipping.dialog.destinations')} error={error}>
      <div className="flex flex-col gap-3">
        {(!restTaken || form.restOfWorld) && (
          <Checkbox
            label={t('sales.shipping.dialog.restOfWorld')}
            checked={form.restOfWorld}
            onCheckedChange={(checked) => {
              onChange({ ...form, restOfWorld: checked === true });
            }}
          />
        )}
        {!form.restOfWorld && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <Input
              type="search"
              aria-label={t('sales.shipping.dialog.searchCountries')}
              placeholder={t('sales.shipping.dialog.searchCountries')}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
            <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
              {countries.map((country) => (
                <CountryRow
                  key={country}
                  country={country}
                  form={form}
                  locale={locale}
                  onChange={onChange}
                />
              ))}
            </ul>
          </div>
        )}
      </div>
    </FormField>
  );
}

/**
 * One country of the destinations list: on or off, and when on with governorates, all of them
 * or some.
 *
 * @param props - The country, the form, the language and the change handler.
 * @param props.country - The country code.
 * @param props.form - The zone's form.
 * @param props.locale - The admin's language.
 * @param props.onChange - Receives the changed form.
 * @returns The row.
 */
function CountryRow({
  country,
  form,
  locale,
  onChange,
}: {
  readonly country: string;
  readonly form: ShippingZoneForm;
  readonly locale: SupportedLocale;
  readonly onChange: (form: ShippingZoneForm) => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const on = form.countries.includes(country);
  const regions = listCountryRegions(country);
  const chosen = form.regions.filter((code) => code.startsWith(`${country}-`));
  const [some, setSome] = useState(chosen.length > 0);
  const setRegions = (codes: readonly string[]) => {
    const others = form.regions.filter((code) => !code.startsWith(`${country}-`));
    onChange({ ...form, regions: [...others, ...codes] });
  };
  return (
    <li className="flex flex-col gap-2">
      <Checkbox
        label={formatRegionName(locale, country)}
        checked={on}
        onCheckedChange={(checked) => {
          onChange(toggleZoneCountry(form, country, checked === true));
          setSome(false);
        }}
      />
      {on && regions.length > 0 && (
        <div className="flex flex-col gap-2 ps-6">
          <FilterSelect
            label={formatRegionName(locale, country)}
            value={some ? 'some' : 'all'}
            options={[
              ['all', t('sales.shipping.dialog.allRegions')],
              ['some', t('sales.shipping.dialog.someRegions')],
            ]}
            onChange={(value) => {
              setSome(value === 'some');
              if (value === 'all') setRegions([]);
            }}
          />
          {some && (
            <div className="grid gap-2 sm:grid-cols-2">
              {regions.map((region) => (
                <Checkbox
                  key={region.code}
                  label={region[locale]}
                  checked={chosen.includes(region.code)}
                  onCheckedChange={(checked) => {
                    setRegions(
                      checked === true
                        ? [...chosen, region.code]
                        : chosen.filter((code) => code !== region.code),
                    );
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/**
 * A rate in the editor's list: its name, days and condition, its price, and edit and remove.
 *
 * @param props - The rate, the currency, whether it is open or refused, and the handlers.
 * @param props.rate - The rate's form.
 * @param props.currency - The store's currency.
 * @param props.selected - Whether it is the one being edited.
 * @param props.refused - Whether a field of it was refused.
 * @param props.onSelect - Opens it.
 * @param props.onRemove - Removes it, or `null` for the last rate.
 * @returns The card.
 */
function RateSummary({
  rate,
  currency,
  selected,
  refused,
  onSelect,
  onRemove,
}: {
  readonly rate: ShippingRateForm;
  readonly currency: StoreCurrency;
  readonly selected: boolean;
  readonly refused: boolean;
  readonly onSelect: () => void;
  readonly onRemove: (() => void) | null;
}): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const name = rate.name || t('sales.shipping.dialog.newRate');
  const price = parseOptionalAmount(rate.price, currency);
  const days = [rate.minDays, rate.maxDays].filter((value) => value !== '').join('–');
  return (
    <div
      className={`flex items-center justify-between gap-3 rounded-lg border p-3 ${
        selected ? 'border-foreground' : refused ? 'border-destructive' : 'border-border'
      }`}
    >
      <div className="flex min-w-0 flex-col">
        <span className="text-body-semibold">{days ? `${name} · ${days}` : name}</span>
        <span className="text-body-small text-muted-foreground">
          {rate.condition === 'price'
            ? t('sales.shipping.rate.conditionPrice')
            : t('sales.shipping.rate.allOrders')}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className="text-body-semibold">
          {rate.kind === 'live'
            ? t('sales.shipping.rate.live')
            : price
              ? formatMinorAmount(locale, price, currency)
              : t('sales.shipping.free')}
        </span>
        <IconButton
          icon="pencil"
          variant="ghost"
          label={t('sales.shipping.dialog.editRate', { name })}
          onClick={onSelect}
        />
        {onRemove && (
          <IconButton
            icon="trash"
            variant="ghost"
            label={t('sales.shipping.dialog.removeRate', { name })}
            onClick={onRemove}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The panel of the rate being edited: name, price, days, condition on the order's price,
 * "only in" governorates, order cutoff, and cash on delivery.
 *
 * @param props - The rate, its place, the currency, the zone's governorates and fee, the
 *   errors, and the change handler.
 * @param props.rate - The rate's form.
 * @param props.index - Its place, for the error fields.
 * @param props.currency - The store's currency.
 * @param props.coveredRegions - The governorates the zone covers.
 * @param props.codFee - The zone's formatted fee, or `null` without cash on delivery.
 * @param props.carriers - The shipping apps connected to the store (for a live rate).
 * @param props.readError - Reads a field's error.
 * @param props.onChange - Receives the change.
 * @returns The panel.
 */
function RatePanel({
  rate,
  index,
  currency,
  coveredRegions,
  codFee,
  carriers,
  readError,
  onChange,
}: {
  readonly rate: ShippingRateForm;
  readonly index: number;
  readonly currency: StoreCurrency;
  readonly coveredRegions: readonly string[];
  readonly codFee: string | null;
  readonly carriers: readonly StoreCarrierRecord[];
  readonly readError: (field: string) => string | undefined;
  readonly onChange: (change: Partial<ShippingRateForm>) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<SalesCatalog>();
  const readFieldError = (name: string) => readError(`rates.${String(index)}.${name}`);
  return (
    <section
      aria-label={t('sales.shipping.dialog.editing', {
        name: rate.name || t('sales.shipping.dialog.newRate'),
      })}
      className="flex flex-col gap-4 rounded-lg bg-muted p-4"
    >
      <h3 className="text-label-default">
        {t('sales.shipping.dialog.editing', {
          name: rate.name || t('sales.shipping.dialog.newRate'),
        })}
      </h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t('sales.shipping.rate.name')} error={readFieldError('name')}>
          <Input
            value={rate.name}
            maxLength={60}
            onChange={(event) => {
              onChange({ name: event.target.value });
            }}
          />
        </FormField>
        {(carriers.length > 0 || rate.kind === 'live') && (
          <FormField label={t('sales.shipping.rate.kind')}>
            <FilterSelect
              label={t('sales.shipping.rate.kind')}
              value={rate.kind}
              options={[
                ['fixed', t('sales.shipping.rate.kindFixed')],
                ['live', t('sales.shipping.rate.kindLive')],
              ]}
              onChange={(value) => {
                const carrier = carriers[0];
                onChange(
                  value === 'live'
                    ? {
                        kind: 'live',
                        carrierAppId: rate.carrierAppId || (carrier?.appId ?? ''),
                        carrierService: rate.carrierService || (carrier?.services[0]?.code ?? ''),
                      }
                    : { kind: 'fixed' },
                );
              }}
            />
          </FormField>
        )}
        {rate.kind === 'live' ? (
          <LiveRateFields
            rate={rate}
            currency={currency}
            carriers={carriers}
            readFieldError={readFieldError}
            onChange={onChange}
          />
        ) : (
          <AmountField
            label={t('sales.shipping.rate.price')}
            helper={t('sales.shipping.rate.priceHelp')}
            value={rate.price}
            currency={currency}
            readOnly={false}
            error={readFieldError('price')}
            onChange={(price) => {
              onChange({ price });
            }}
          />
        )}
        <FormField label={t('sales.shipping.rate.minDays')} error={readFieldError('minDays')}>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={60}
            value={rate.minDays}
            onChange={(event) => {
              onChange({ minDays: event.target.value });
            }}
          />
        </FormField>
        <FormField label={t('sales.shipping.rate.maxDays')} error={readFieldError('maxDays')}>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={60}
            value={rate.maxDays}
            onChange={(event) => {
              onChange({ maxDays: event.target.value });
            }}
          />
        </FormField>
        <FormField label={t('sales.shipping.rate.condition')}>
          <FilterSelect
            label={t('sales.shipping.rate.condition')}
            value={rate.condition}
            options={[
              ['none', t('sales.shipping.rate.conditionNone')],
              ['price', t('sales.shipping.rate.conditionPrice')],
            ]}
            onChange={(value) => {
              onChange({ condition: value === 'price' ? 'price' : 'none' });
            }}
          />
        </FormField>
        <FormField label={t('sales.shipping.rate.cutoff')} error={readFieldError('cutoff')}>
          <Input
            type="time"
            value={rate.cutoff}
            onChange={(event) => {
              onChange({ cutoff: event.target.value });
            }}
          />
        </FormField>
        {rate.condition === 'price' && (
          <>
            <AmountField
              label={t('sales.shipping.rate.minSubtotal')}
              value={rate.minSubtotal}
              currency={currency}
              readOnly={false}
              error={readFieldError('minSubtotal')}
              onChange={(minSubtotal) => {
                onChange({ minSubtotal });
              }}
            />
            <AmountField
              label={t('sales.shipping.rate.maxSubtotal')}
              value={rate.maxSubtotal}
              currency={currency}
              readOnly={false}
              error={readFieldError('maxSubtotal')}
              onChange={(maxSubtotal) => {
                onChange({ maxSubtotal });
              }}
            />
          </>
        )}
      </div>
      {coveredRegions.length > 0 && (
        <FormField label={t('sales.shipping.rate.onlyIn')} error={readFieldError('regions')}>
          <div className="flex flex-col gap-2">
            <Checkbox
              label={t('sales.shipping.rate.wholeZone')}
              checked={rate.regions.length === 0}
              onCheckedChange={(checked) => {
                if (checked === true) onChange({ regions: [] });
              }}
            />
            <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
              {coveredRegions.map((code) => (
                <Checkbox
                  key={code}
                  label={readRegionName(code, locale) ?? code}
                  checked={rate.regions.includes(code)}
                  onCheckedChange={(checked) => {
                    onChange({
                      regions:
                        checked === true
                          ? [...rate.regions, code]
                          : rate.regions.filter((other) => other !== code),
                    });
                  }}
                />
              ))}
            </div>
          </div>
        </FormField>
      )}
      {codFee !== null && (
        <Checkbox
          label={t('sales.shipping.rate.codAllowed', { fee: codFee })}
          checked={rate.codAllowed}
          onCheckedChange={(checked) => {
            onChange({ codAllowed: checked === true });
          }}
        />
      )}
    </section>
  );
}

/**
 * A live rate's fields (P5-08): the shipping app and its service that price it at checkout,
 * and the backup price shown when the app does not answer in time.
 *
 * @param props - The rate, the currency, the connected carriers, the errors and the handler.
 * @param props.rate - The rate's form.
 * @param props.currency - The store's currency.
 * @param props.carriers - The shipping apps connected to the store.
 * @param props.readFieldError - Reads one of the rate's field errors.
 * @param props.onChange - Receives the change.
 * @returns The fields.
 */
function LiveRateFields({
  rate,
  currency,
  carriers,
  readFieldError,
  onChange,
}: {
  readonly rate: ShippingRateForm;
  readonly currency: StoreCurrency;
  readonly carriers: readonly StoreCarrierRecord[];
  readonly readFieldError: (name: string) => string | undefined;
  readonly onChange: (change: Partial<ShippingRateForm>) => void;
}): React.JSX.Element {
  const { t } = useI18n<SalesCatalog>();
  const carrier = carriers.find((candidate) => candidate.appId === rate.carrierAppId);
  return (
    <>
      <FormField label={t('sales.shipping.rate.carrier')} error={readFieldError('carrier')}>
        <FilterSelect
          label={t('sales.shipping.rate.carrier')}
          value={rate.carrierAppId}
          options={carriers.map((candidate) => [candidate.appId, candidate.appName])}
          onChange={(appId) => {
            const chosen = carriers.find((candidate) => candidate.appId === appId);
            onChange({ carrierAppId: appId, carrierService: chosen?.services[0]?.code ?? '' });
          }}
        />
      </FormField>
      <FormField label={t('sales.shipping.rate.service')}>
        <FilterSelect
          label={t('sales.shipping.rate.service')}
          value={rate.carrierService}
          options={(carrier?.services ?? []).map((service) => [service.code, service.name])}
          onChange={(service) => {
            onChange({ carrierService: service });
          }}
        />
      </FormField>
      <AmountField
        label={t('sales.shipping.rate.fallback')}
        helper={t('sales.shipping.rate.fallbackHelp')}
        value={rate.fallbackPrice}
        currency={currency}
        readOnly={false}
        error={readFieldError('carrier.fallbackPrice')}
        onChange={(fallbackPrice) => {
          onChange({ fallbackPrice });
        }}
      />
    </>
  );
}
