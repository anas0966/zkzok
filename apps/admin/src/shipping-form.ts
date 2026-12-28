/**
 * The shipping zone editor's form (Figma 121, P4-03c): a saved zone into text fields and back
 * into the API's input, refusing what the server would before it is sent; and the summaries
 * screen 42 shows (a zone's delivery days). Amounts are typed in the store currency.
 * @module admin
 */
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatOptionalAmount, parseOptionalAmount } from './product-editor/form.ts';
import type { ShippingRateRecord, ShippingZoneInput, ShippingZoneRecord } from './shipping-api.ts';

/** A rate as the editor types it. */
export interface ShippingRateForm {
  /** Keeps the rate apart in the list while it is edited (not saved). */
  readonly key: string;
  readonly name: string;
  readonly minDays: string;
  readonly maxDays: string;
  readonly price: string;
  readonly condition: 'none' | 'price';
  readonly minSubtotal: string;
  readonly maxSubtotal: string;
  readonly regions: readonly string[];
  readonly cutoff: string;
  readonly codAllowed: boolean;
  /** A fixed price, or priced at checkout by a shipping app (P5-08). */
  readonly kind: 'fixed' | 'live';
  readonly carrierAppId: string;
  readonly carrierService: string;
  /** A live rate's backup price; empty hides the rate when the app does not answer. */
  readonly fallbackPrice: string;
}

/** A zone as the editor types it. */
export interface ShippingZoneForm {
  readonly name: string;
  readonly restOfWorld: boolean;
  readonly countries: readonly string[];
  readonly regions: readonly string[];
  readonly codEnabled: boolean;
  readonly codFee: string;
  readonly rates: readonly ShippingRateForm[];
}

/** Why a field was refused: empty, or not a valid value. */
export type ShippingFormProblem = 'required' | 'invalid';

/** The refused fields, by the API's names (`name`, `rates.1.price`…). */
export type ShippingFormErrors = Readonly<Record<string, ShippingFormProblem>>;

/** The editor's next rate key. */
let nextRateKey = 0;

/**
 * Makes a key for a rate of the editor's list.
 *
 * @returns A key unique in this page.
 */
function createRateKey(): string {
  nextRateKey += 1;
  return `rate-${String(nextRateKey)}`;
}

/**
 * Writes an optional number of days for an input.
 *
 * @param days - The days, if any.
 * @returns The text.
 */
function formatOptionalDays(days: number | null): string {
  return days === null ? '' : String(days);
}

/**
 * Turns a saved rate into the editor's form, or makes a new one.
 *
 * @param rate - The rate, or `null` for a new one.
 * @param currency - The store's currency.
 * @param name - A new rate's name.
 * @returns The rate's form.
 */
export function convertShippingRateToForm(
  rate: ShippingRateRecord | null,
  currency: StoreCurrency,
  name = '',
): ShippingRateForm {
  return {
    key: createRateKey(),
    name: rate?.name ?? name,
    minDays: formatOptionalDays(rate?.minDays ?? null),
    maxDays: formatOptionalDays(rate?.maxDays ?? null),
    price: rate ? formatOptionalAmount(rate.price, currency) : '',
    condition: rate?.minSubtotal != null || rate?.maxSubtotal != null ? 'price' : 'none',
    minSubtotal: formatOptionalAmount(rate?.minSubtotal ?? null, currency),
    maxSubtotal: formatOptionalAmount(rate?.maxSubtotal ?? null, currency),
    regions: rate?.regions ?? [],
    cutoff: rate?.cutoff ?? '',
    codAllowed: rate?.codAllowed ?? true,
    kind: rate?.carrier ? 'live' : 'fixed',
    carrierAppId: rate?.carrier?.appId ?? '',
    carrierService: rate?.carrier?.service ?? '',
    fallbackPrice: formatOptionalAmount(rate?.carrier?.fallbackPrice ?? null, currency),
  };
}

/**
 * Turns a saved zone into the editor's form, or makes a new one with one rate.
 *
 * @param zone - The zone, or `null` for a new one.
 * @param currency - The store's currency.
 * @param rateName - A new zone's first rate name ("Standard").
 * @returns The form.
 */
export function convertShippingZoneToForm(
  zone: ShippingZoneRecord | null,
  currency: StoreCurrency,
  rateName: string,
): ShippingZoneForm {
  return {
    name: zone?.name ?? '',
    restOfWorld: zone?.restOfWorld ?? false,
    countries: zone?.countries ?? [],
    regions: zone?.regions ?? [],
    codEnabled: zone?.codEnabled ?? false,
    codFee: formatOptionalAmount(zone?.codFee ?? 0, currency),
    rates: zone
      ? zone.rates.map((rate) => convertShippingRateToForm(rate, currency))
      : [convertShippingRateToForm(null, currency, rateName)],
  };
}

/**
 * Reads an optional whole number of days, 0 to 60.
 *
 * @param text - As typed.
 * @returns The days, `null` when empty, `undefined` when invalid.
 */
function parseOptionalDays(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const days = Number(trimmed);
  return Number.isInteger(days) && days >= 0 && days <= 60 ? days : undefined;
}

/**
 * Checks the editor's form and turns it into what the API saves. What the server checks
 * against the store's other zones (overlaps) is left to it.
 *
 * @param form - The form.
 * @param currency - The store's currency.
 * @returns The input, or the refused fields.
 * @see convertShippingZoneToForm - the way in.
 */
export function convertShippingZoneFormToInput(
  form: ShippingZoneForm,
  currency: StoreCurrency,
): { readonly input: ShippingZoneInput } | { readonly errors: ShippingFormErrors } {
  const errors: Record<string, ShippingFormProblem> = {};
  if (form.name.trim() === '') errors['name'] = 'required';
  if (!form.restOfWorld && form.countries.length === 0) errors['countries'] = 'required';
  const codFee = parseOptionalAmount(form.codFee, currency);
  if (codFee === undefined) errors['codFee'] = 'invalid';
  if (form.rates.length === 0) errors['rates'] = 'required';
  const rates = form.rates.map((rate, index) => {
    const field = `rates.${String(index)}`;
    if (rate.name.trim() === '') errors[`${field}.name`] = 'required';
    const live = rate.kind === 'live';
    const price = live ? 0 : parseOptionalAmount(rate.price, currency);
    if (price === null || price === undefined) {
      errors[`${field}.price`] = price === null ? 'required' : 'invalid';
    }
    const fallbackPrice = live ? parseOptionalAmount(rate.fallbackPrice, currency) : null;
    if (fallbackPrice === undefined) errors[`${field}.carrier.fallbackPrice`] = 'invalid';
    if (live && (rate.carrierAppId === '' || rate.carrierService === '')) {
      errors[`${field}.carrier`] = 'required';
    }
    const minDays = parseOptionalDays(rate.minDays);
    const maxDays = parseOptionalDays(rate.maxDays);
    if (minDays === undefined) errors[`${field}.minDays`] = 'invalid';
    if (maxDays === undefined || (minDays != null && maxDays != null && maxDays < minDays)) {
      errors[`${field}.maxDays`] = 'invalid';
    }
    const byPrice = rate.condition === 'price';
    const minSubtotal = byPrice ? parseOptionalAmount(rate.minSubtotal, currency) : null;
    const maxSubtotal = byPrice ? parseOptionalAmount(rate.maxSubtotal, currency) : null;
    if (minSubtotal === undefined) errors[`${field}.minSubtotal`] = 'invalid';
    if (
      maxSubtotal === undefined ||
      (minSubtotal != null && maxSubtotal != null && maxSubtotal < minSubtotal)
    ) {
      errors[`${field}.maxSubtotal`] = 'invalid';
    }
    if (byPrice && minSubtotal === null && maxSubtotal === null) {
      errors[`${field}.minSubtotal`] = 'required';
    }
    return {
      name: rate.name.trim(),
      minDays: minDays ?? null,
      maxDays: maxDays ?? null,
      price: price ?? 0,
      minSubtotal: minSubtotal ?? null,
      maxSubtotal: maxSubtotal ?? null,
      regions: form.restOfWorld ? [] : [...rate.regions],
      cutoff: rate.cutoff.trim() || null,
      codAllowed: rate.codAllowed,
      carrier: live
        ? {
            appId: rate.carrierAppId,
            service: rate.carrierService,
            fallbackPrice: fallbackPrice ?? null,
          }
        : null,
    };
  });
  if (Object.keys(errors).length > 0) return { errors };
  return {
    input: {
      name: form.name.trim(),
      restOfWorld: form.restOfWorld,
      countries: form.restOfWorld ? [] : [...form.countries],
      regions: form.restOfWorld ? [] : [...form.regions],
      codEnabled: form.codEnabled,
      codFee: codFee ?? 0,
      rates,
    },
  };
}

/**
 * Sums up a zone's delivery days for screen 42's second card: the fastest rate's first day to
 * the slowest rate's last.
 *
 * @param rates - The zone's rates.
 * @returns The range, or `null` when no rate gives days.
 */
export function calculateZoneDeliveryDays(
  rates: readonly Pick<ShippingRateRecord, 'minDays' | 'maxDays'>[],
): { readonly min: number; readonly max: number } | null {
  const days = rates.flatMap((rate) =>
    [rate.minDays, rate.maxDays].filter((value): value is number => value !== null),
  );
  return days.length === 0 ? null : { min: Math.min(...days), max: Math.max(...days) };
}

/**
 * Turns a country on or off in the zone's form: off drops its regions too.
 *
 * @param form - The form.
 * @param country - The country code.
 * @param on - Whether the zone covers it.
 * @returns The form.
 */
export function toggleZoneCountry(
  form: ShippingZoneForm,
  country: string,
  on: boolean,
): ShippingZoneForm {
  const isInCountry = (code: string) => code.startsWith(`${country}-`);
  return {
    ...form,
    countries: on
      ? [...new Set([...form.countries, country])]
      : form.countries.filter((code) => code !== country),
    regions: on ? form.regions : form.regions.filter((code) => !isInCountry(code)),
    rates: on
      ? form.rates
      : form.rates.map((rate) => ({
          ...rate,
          regions: rate.regions.filter((code) => !isInCountry(code)),
        })),
  };
}
