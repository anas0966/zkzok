/**
 * Screen 57's shipping card (P5-08): how the shipment goes. Either a label bought from a
 * connected shipping app (each carrier's quote for the chosen box and weight, cheapest first),
 * or a carrier and tracking number typed by hand; the cash the courier collects on a
 * cash-on-delivery order; and whether the customer is told.
 * @module admin
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  FormField,
  Input,
  Radio,
  RadioGroup,
} from '@zkzok/ui';
import { FilterSelect } from './filter-select.tsx';
import type { OrdersCatalog } from './messages.ts';
import { formatOrderMoney } from './orders-page.tsx';
import {
  buildOrderLabelQuotesQueryKey,
  buildShippingPackagesQueryKey,
  requestOrderLabelQuotes,
  requestShippingPackages,
  type OrderLabelQuotesRecord,
} from './shipping-api.ts';

/** The longest carrier name and tracking number (as the API). */
const MAX_TRACKING = 100;

/** The heaviest parcel a label is asked for, in grams (as the API). */
export const MAX_LABEL_WEIGHT_GRAMS = 70_000;

/** The "no box" choice: the platform's standard box. */
const NO_PACKAGE = 'none';

/** How the shipment goes, as screen 57 types it. */
export interface ShipmentMethod {
  /** `manual`, or the label's `{appId}:{service}`. */
  readonly choice: string;
  readonly carrier: string;
  readonly trackingNumber: string;
  /** The box, or empty for the standard one. */
  readonly packageId: string;
  /** The weight in grams, as typed. */
  readonly weight: string;
  readonly notifyCustomer: boolean;
}

/** A new shipment's method: by hand, 1 kg, the customer told. */
export const DEFAULT_SHIPMENT_METHOD: ShipmentMethod = {
  choice: 'manual',
  carrier: '',
  trackingNumber: '',
  packageId: '',
  weight: '1000',
  notifyCustomer: true,
};

/**
 * Reads the typed weight when it is one a label can be asked for.
 *
 * @param method - The method.
 * @returns The grams, or `null`.
 */
export function readShipmentWeight(method: ShipmentMethod): number | null {
  const grams = Number(method.weight);
  return method.weight.trim() !== '' &&
    Number.isInteger(grams) &&
    grams > 0 &&
    grams <= MAX_LABEL_WEIGHT_GRAMS
    ? grams
    : null;
}

/**
 * Finds the quote the method picked.
 *
 * @param method - The method.
 * @param quotes - The carriers' quotes.
 * @returns The quote, or `null` for a shipment typed by hand.
 */
export function findChosenLabelQuote(
  method: ShipmentMethod,
  quotes: OrderLabelQuotesRecord | undefined,
): OrderLabelQuotesRecord['quotes'][number] | null {
  return (
    quotes?.quotes.find((quote) => `${quote.appId}:${quote.service}` === method.choice) ?? null
  );
}

/**
 * Reads the carriers' quotes for the shipment's box and weight, kept while a new one loads.
 *
 * @param storeId - The store.
 * @param orderId - The order.
 * @param locationId - Where it leaves from.
 * @param method - The method (its box and weight).
 * @returns The query.
 */
export function useOrderLabelQuotes(
  storeId: string,
  orderId: string,
  locationId: string,
  method: ShipmentMethod,
): ReturnType<typeof useQuery<OrderLabelQuotesRecord>> {
  const weightGrams = readShipmentWeight(method) ?? 0;
  const parcel = { locationId, packageId: method.packageId || null, weightGrams };
  return useQuery({
    queryKey: buildOrderLabelQuotesQueryKey(storeId, orderId, parcel),
    queryFn: () => requestOrderLabelQuotes(storeId, orderId, parcel),
    enabled: locationId !== '' && weightGrams > 0,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/**
 * The shipping card: the carriers' labels with their prices and days, or tracking typed by
 * hand; the box and weight a label is priced for; the cash to collect; telling the customer.
 *
 * @param props - The store, the order's currency, the quotes and the method.
 * @param props.storeId - The store.
 * @param props.currency - The order's currency.
 * @param props.quotes - The carriers' quotes, if read.
 * @param props.quotesFailed - Whether asking the carriers failed.
 * @param props.method - The method.
 * @param props.onChange - Receives the change.
 * @returns The card.
 */
export function ShipmentMethodCard({
  storeId,
  currency,
  quotes,
  quotesFailed,
  method,
  onChange,
}: {
  readonly storeId: string;
  readonly currency: string;
  readonly quotes: OrderLabelQuotesRecord | undefined;
  readonly quotesFailed: boolean;
  readonly method: ShipmentMethod;
  readonly onChange: (change: Partial<ShipmentMethod>) => void;
}): React.JSX.Element {
  const { t, locale } = useI18n<OrdersCatalog>();
  const packages = useQuery({
    queryKey: buildShippingPackagesQueryKey(storeId),
    queryFn: () => requestShippingPackages(storeId),
  });
  const boxes = packages.data ?? [];
  const label = method.choice !== 'manual';
  const weightRefused = readShipmentWeight(method) === null;
  return (
    <Card>
      <CardHeader title={t('fulfill.shipping')} description={t('fulfill.shippingBody')} />
      <CardContent className="grid gap-4">
        <RadioGroup
          value={method.choice}
          aria-label={t('fulfill.shipping')}
          onValueChange={(choice) => {
            onChange({ choice });
          }}
        >
          {quotes?.quotes.map((quote) => (
            <Radio
              key={`${quote.appId}:${quote.service}`}
              value={`${quote.appId}:${quote.service}`}
              label={t('fulfill.label.option', {
                carrier: quote.appName,
                service: quote.serviceName,
                price: formatOrderMoney(locale, quote.amount, quote.currency),
              })}
            />
          ))}
          <Radio value="manual" label={t('fulfill.label.manual')} />
        </RadioGroup>
        {quotesFailed && <Alert variant="warning" title={t('fulfill.label.unavailable')} />}
        {(label || (quotes?.quotes.length ?? 0) > 0) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('fulfill.label.package')}>
              <FilterSelect
                label={t('fulfill.label.package')}
                value={method.packageId || (boxes.find((box) => box.isDefault)?.id ?? NO_PACKAGE)}
                className="w-full"
                options={[
                  ...boxes.map((box): [string, string] => [box.id, box.name]),
                  ...(boxes.length === 0
                    ? [[NO_PACKAGE, t('fulfill.label.standardBox')] as [string, string]]
                    : []),
                ]}
                onChange={(packageId) => {
                  onChange({ packageId: packageId === NO_PACKAGE ? '' : packageId });
                }}
              />
            </FormField>
            <FormField
              label={t('fulfill.label.weight')}
              error={weightRefused ? t('fulfill.label.weightInvalid') : undefined}
            >
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_LABEL_WEIGHT_GRAMS}
                value={method.weight}
                onChange={(event) => {
                  onChange({ weight: event.target.value });
                }}
              />
            </FormField>
          </div>
        )}
        {!label && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t('fulfill.carrier')}>
              <Input
                value={method.carrier}
                maxLength={MAX_TRACKING}
                onChange={(event) => {
                  onChange({ carrier: event.target.value });
                }}
              />
            </FormField>
            <FormField label={t('fulfill.trackingNumber')}>
              <Input
                dir="ltr"
                value={method.trackingNumber}
                maxLength={MAX_TRACKING}
                onChange={(event) => {
                  onChange({ trackingNumber: event.target.value });
                }}
              />
            </FormField>
          </div>
        )}
        {label && quotes?.codAmount != null && (
          <Alert
            variant="info"
            title={t('fulfill.label.cod', {
              amount: formatOrderMoney(locale, quotes.codAmount, currency),
            })}
          />
        )}
        <Checkbox
          label={t('fulfill.notify')}
          checked={method.notifyCustomer}
          onCheckedChange={(checked) => {
            onChange({ notifyCustomer: checked === true });
          }}
        />
      </CardContent>
    </Card>
  );
}
