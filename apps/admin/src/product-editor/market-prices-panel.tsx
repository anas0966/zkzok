/**
 * The prices-by-market tab (Figma 18c): a card per store market. The primary market uses the
 * store prices; each other market shows the store price until the merchant turns on fixed
 * prices, set per variant in that market's currency. Conversion between currencies arrives
 * with checkout (phase 4). Saves every market at once; reports unsaved changes to the page.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  MARKET_COUNTRIES,
  type MarketCountry,
  type StoreCurrency,
} from '@zkzok/core/stores/catalog';
import { formatRegionName } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Alert, Badge, Button, Card, CardContent, CardHeader, Switch, useToast } from '@zkzok/ui';
import { useEffect, useState } from 'react';
import { buildProductQueryKey } from '../catalog-shared.tsx';
import type { ProductCatalog } from '../messages.ts';
import { formatMinorRange } from '@zkzok/core/stores/money';
import { saveProductMarketPrices, type ProductRecord } from '../products-api.ts';
import { AmountField } from './cards.tsx';
import type { ProductFormErrors } from './form.ts';
import {
  convertMarketPricesFormToInput,
  convertMarketPricesToForm,
  type MarketForm,
  type MarketPricesForm,
} from './market-prices-form.ts';

/** Props of `MarketPricesPanel`. */
export interface MarketPricesPanelProps {
  readonly storeId: string;
  readonly product: ProductRecord;
  readonly currency: StoreCurrency;
  readonly primaryMarket: MarketCountry;
  readonly otherMarkets: readonly MarketCountry[];
  readonly readOnly: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}

/**
 * The prices-by-market tab.
 *
 * @param props - The product, the store's currency and markets, access, and where to report changes.
 * @returns The panel.
 * @see convertMarketPricesFormToInput - what it saves.
 */
export function MarketPricesPanel({
  storeId,
  product,
  currency,
  primaryMarket,
  otherMarkets,
  readOnly,
  onDirtyChange,
}: MarketPricesPanelProps): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [saved, setSaved] = useState(() => convertMarketPricesToForm(product, otherMarkets));
  const [form, setForm] = useState<MarketPricesForm>(saved);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const dirty = JSON.stringify(saved) !== JSON.stringify(form);

  // Newer saved prices or variants (another save of the product) replace an untouched form.
  const sourceKey = JSON.stringify([
    product.variants.map((v) => v.id),
    product.marketPrices,
    otherMarkets,
  ]);
  useEffect(() => {
    if (dirty) return;
    const next = convertMarketPricesToForm(product, otherMarkets);
    setSaved(next);
    setForm(next);
  }, [sourceKey]);

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const save = useMutation({
    mutationFn: (prices: Parameters<typeof saveProductMarketPrices>[2]) =>
      saveProductMarketPrices(storeId, product.id, prices),
    onSuccess: (prices) => {
      const next = { ...product, marketPrices: [...prices] };
      queryClient.setQueryData<ProductRecord>(
        buildProductQueryKey(storeId, 'product', product.id),
        (current) => current && { ...current, marketPrices: [...prices] },
      );
      const nextForm = convertMarketPricesToForm(next, otherMarkets);
      setSaved(nextForm);
      setForm(nextForm);
      showToast({ variant: 'success', title: t('admin.productEditor.markets.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const submit = (): void => {
    const result = convertMarketPricesFormToInput(form, product);
    if ('errors' in result) {
      setErrors(result.errors);
      showToast({ variant: 'error', title: t('admin.productEditor.error.fixFields') });
      return;
    }
    setErrors({});
    save.mutate(result.input);
  };

  const prices = product.variants.map((variant) => variant.priceMinor);
  const storePrice = formatMinorRange(locale, Math.min(...prices), Math.max(...prices), currency);
  const describeError = (field: string): string | undefined => {
    const error = errors[field];
    return error ? t(`admin.productEditor.error.${error}`) : undefined;
  };
  const updateMarket = (market: MarketCountry, entry: MarketForm): void => {
    setForm((current) => ({ ...current, [market]: entry }));
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title={`${formatRegionName(locale, primaryMarket)} · ${MARKET_COUNTRIES[primaryMarket]}`}
          description={t('admin.productEditor.markets.storePrices', { price: storePrice })}
          className="pb-6"
        >
          <Badge variant="secondary" className="mt-1 self-start">
            {t('admin.productEditor.markets.primary')}
          </Badge>
        </CardHeader>
      </Card>
      {otherMarkets.length === 0 && (
        <Alert variant="info" title={t('admin.productEditor.markets.none')} />
      )}
      {otherMarkets.map((market) => {
        const entry = form[market] ?? { fixed: false, prices: {} };
        const marketCurrency = MARKET_COUNTRIES[market];
        const marketName = formatRegionName(locale, market);
        return (
          <Card key={market}>
            <CardHeader title={`${marketName} · ${marketCurrency}`}>
              <Switch
                className="mt-2"
                label={t('admin.productEditor.markets.fixed')}
                checked={entry.fixed}
                disabled={readOnly}
                onCheckedChange={(fixed) => {
                  updateMarket(market, { ...entry, fixed });
                }}
              />
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {entry.fixed ? (
                product.variants.map((variant) => {
                  const row = entry.prices[variant.id] ?? { price: '', compareAt: '' };
                  const field = `${market}.${variant.id}`;
                  const updateRow = (change: Partial<typeof row>): void => {
                    updateMarket(market, {
                      ...entry,
                      prices: { ...entry.prices, [variant.id]: { ...row, ...change } },
                    });
                  };
                  return (
                    <fieldset
                      key={variant.id}
                      className="grid gap-3 border-b border-border pb-4 last:border-b-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_12rem_12rem] md:items-start"
                    >
                      <legend className="sr-only">
                        {variant.optionValues.join(' / ') ||
                          t('admin.productEditor.markets.single')}
                      </legend>
                      <span aria-hidden="true" className="text-label-default md:pt-8">
                        <bdi>
                          {variant.optionValues.join(' / ') ||
                            t('admin.productEditor.markets.single')}
                        </bdi>
                      </span>
                      <AmountField
                        label={t('admin.productEditor.markets.price', { currency: marketCurrency })}
                        value={row.price}
                        currency={marketCurrency}
                        readOnly={readOnly}
                        error={describeError(`${field}.price`)}
                        onChange={(price) => {
                          updateRow({ price });
                        }}
                      />
                      <AmountField
                        label={t('admin.productEditor.markets.compareAt', {
                          currency: marketCurrency,
                        })}
                        value={row.compareAt}
                        currency={marketCurrency}
                        readOnly={readOnly}
                        error={describeError(`${field}.compareAt`)}
                        onChange={(compareAt) => {
                          updateRow({ compareAt });
                        }}
                      />
                    </fieldset>
                  );
                })
              ) : (
                <p className="text-body-small text-muted-foreground">
                  {t('admin.productEditor.markets.storePrice', {
                    price: storePrice,
                    currency: marketCurrency,
                  })}
                </p>
              )}
            </CardContent>
          </Card>
        );
      })}
      {!readOnly && otherMarkets.length > 0 && (
        <div className="flex justify-end">
          <Button type="button" disabled={!dirty || save.isPending} onClick={submit}>
            {save.isPending
              ? t('admin.productEditor.saving')
              : t('admin.productEditor.markets.save')}
          </Button>
        </div>
      )}
    </div>
  );
}
