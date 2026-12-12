/**
 * The inventory screens' forms (P2-07): the location dialog (screens 11, 44, 87) and the
 * transfer form (screen 88). Pure functions, tested without a browser.
 * @module admin
 */
import { INVENTORY_LIMITS, type LocationKind } from '@zkzok/core/inventory/rules';
import type { MarketCountry } from '@zkzok/core/stores/catalog';
import { buildCsv } from './csv.ts';
import type {
  LocationInput,
  LocationRecord,
  TransferInput,
  TransferStockRecord,
} from './inventory-api.ts';
import type { StockRowRecord } from './stock-api.ts';

/** Why a location field is refused. */
export type LocationFormError = 'required' | 'number';

/** What the location dialog edits. */
export interface LocationForm {
  readonly name: string;
  readonly kind: LocationKind;
  readonly operatorName: string;
  readonly addressLine: string;
  readonly city: string;
  readonly country: MarketCountry;
  readonly phone: string;
  /** Typed as text; empty for no capacity. */
  readonly capacityUnits: string;
}

/**
 * The form of a new location in a country.
 *
 * @param country - Where it is (the store's or account's country).
 * @returns The form.
 */
export function createEmptyLocationForm(country: MarketCountry): LocationForm {
  return {
    name: '',
    kind: 'warehouse',
    operatorName: '',
    addressLine: '',
    city: '',
    country,
    phone: '',
    capacityUnits: '',
  };
}

/**
 * Turns a saved location into the dialog's form.
 *
 * @param location - The location.
 * @returns The form.
 * @see convertLocationFormToInput - the way back.
 */
export function convertLocationToForm(
  location: Pick<
    LocationRecord,
    | 'name'
    | 'kind'
    | 'operatorName'
    | 'addressLine'
    | 'city'
    | 'country'
    | 'phone'
    | 'capacityUnits'
  >,
): LocationForm {
  return {
    name: location.name,
    kind: location.kind,
    operatorName: location.operatorName ?? '',
    addressLine: location.addressLine ?? '',
    city: location.city ?? '',
    country: location.country,
    phone: location.phone ?? '',
    capacityUnits: location.capacityUnits === null ? '' : String(location.capacityUnits),
  };
}

/**
 * Checks the dialog's form and turns it into what the API saves.
 *
 * @param form - The form.
 * @returns The input, or the problems by field.
 * @see convertLocationToForm - the way out.
 */
export function convertLocationFormToInput(
  form: LocationForm,
):
  | { readonly input: LocationInput }
  | { readonly errors: Readonly<Record<string, LocationFormError>> } {
  const errors: Record<string, LocationFormError> = {};
  if (form.name.trim() === '') errors['name'] = 'required';
  const capacity = form.capacityUnits.trim();
  const units = Number(capacity);
  if (
    capacity !== '' &&
    (!/^\d+$/u.test(capacity) || units < 1 || units > INVENTORY_LIMITS.capacityUnits)
  ) {
    errors['capacityUnits'] = 'number';
  }
  if (Object.keys(errors).length > 0) return { errors };
  const readOptional = (text: string) => text.trim() || null;
  return {
    input: {
      name: form.name.trim(),
      kind: form.kind,
      operatorName: form.kind === 'third_party' ? readOptional(form.operatorName) : null,
      addressLine: readOptional(form.addressLine),
      city: readOptional(form.city),
      country: form.country,
      phone: readOptional(form.phone),
      capacityUnits: capacity === '' ? null : units,
    },
  };
}

/** A transfer's route as chosen in the form; empty until chosen. */
export interface TransferRouteForm {
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly fromStoreId: string;
  readonly toStoreId: string;
}

/**
 * Tells whether a route is complete and moves somewhere (another location, or another store).
 *
 * @param route - The route.
 * @returns True when the items can be listed.
 */
export function isTransferRouteReady(route: TransferRouteForm): boolean {
  const complete = Boolean(
    route.fromLocationId && route.toLocationId && route.fromStoreId && route.toStoreId,
  );
  return (
    complete &&
    (route.fromLocationId !== route.toLocationId || route.fromStoreId !== route.toStoreId)
  );
}

/**
 * Keeps a quantity within what the source holds and the limit.
 *
 * @param quantity - The quantity wanted.
 * @param atSource - What the source holds.
 * @returns A whole number from 0 to what the source holds.
 */
export function normalizeTransferQuantity(quantity: number, atSource: number): number {
  if (!Number.isFinite(quantity)) return 0;
  return Math.min(Math.max(Math.trunc(quantity), 0), atSource, INVENTORY_LIMITS.quantity);
}

/**
 * Turns the transfer form into what the API saves: lines with a quantity only, and only for
 * products the destination store has.
 *
 * @param fields - Route, reason and shipping.
 * @param rows - The items the source holds.
 * @param quantities - The chosen quantity of each item, by variant id.
 * @returns The input, or `null` when no line has a quantity.
 */
export function convertTransferFormToInput(
  fields: TransferRouteForm & {
    readonly reason: TransferInput['reason'];
    readonly carrier: string;
    readonly trackingNumber: string;
    readonly expectedOn: string;
  },
  rows: readonly TransferStockRecord[],
  quantities: Readonly<Record<string, number>>,
): TransferInput | null {
  const lines = rows.flatMap((row) => {
    const quantity = normalizeTransferQuantity(quantities[row.variant.id] ?? 0, row.atSource);
    return quantity > 0 && row.toVariantId ? [{ variantId: row.variant.id, quantity }] : [];
  });
  if (lines.length === 0) return null;
  return {
    fromLocationId: fields.fromLocationId,
    toLocationId: fields.toLocationId,
    fromStoreId: fields.fromStoreId,
    toStoreId: fields.toStoreId,
    reason: fields.reason,
    carrier: fields.carrier.trim() || null,
    trackingNumber: fields.trackingNumber.trim() || null,
    expectedOn: fields.expectedOn || null,
    lines,
  };
}

/** Why an adjustment cannot be saved (each has a message). */
export type AdjustmentError = 'invalid' | 'unchanged';

/**
 * Works out the difference an adjustment saves from the available quantity shown and the new
 * one typed (screen 16's popover). Quantities change by difference, so a change made by
 * someone else meanwhile still counts.
 *
 * @param current - The available quantity shown.
 * @param typed - The new available quantity as typed.
 * @returns The difference, or why it cannot be saved.
 */
export function calculateAdjustmentDelta(
  current: number,
  typed: string,
): { readonly delta: number } | { readonly error: AdjustmentError } {
  const value = typed.trim();
  if (!/^\d{1,8}$/u.test(value) || Number(value) > INVENTORY_LIMITS.quantity) {
    return { error: 'invalid' };
  }
  const delta = Number(value) - current;
  return delta === 0 ? { error: 'unchanged' } : { delta };
}

/**
 * Names a variant for stock screens: "Linen Shirt · White / L", or the product title alone
 * for a product without options.
 *
 * @param variant - Its product title and option values.
 * @param variant.productTitle - The product's title.
 * @param variant.optionValues - Its option values.
 * @returns The name.
 */
export function formatVariantLabel(variant: {
  readonly productTitle: string;
  readonly optionValues: readonly string[];
}): string {
  return variant.optionValues.length > 0
    ? `${variant.productTitle} · ${variant.optionValues.join(' / ')}`
    : variant.productTitle;
}

/**
 * Builds screen 16's export: one row per variant with its quantities and status, with
 * formulas neutralised.
 *
 * @param headings - Column titles, in the admin's language: variant, SKU, on hand,
 *   committed, incoming, available, status.
 * @param rows - The stock rows.
 * @param describeStatus - Names a status in the admin's language.
 * @returns The CSV text.
 * @see buildCsv - the format.
 * @see formatVariantLabel - the variant's name.
 */
export function buildStockCsv(
  headings: readonly [string, string, string, string, string, string, string],
  rows: readonly StockRowRecord[],
  describeStatus: (status: StockRowRecord['status']) => string,
): string {
  return buildCsv(
    headings,
    rows.map((row) => [
      formatVariantLabel(row.variant),
      row.variant.sku ?? '',
      String(row.onHand),
      String(row.reserved),
      String(row.incoming),
      String(row.available),
      describeStatus(row.status),
    ]),
  );
}
