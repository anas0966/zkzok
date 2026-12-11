/**
 * The editor's variants card (Figma 18 "Variants", 218 list): up to three options with their
 * values, and the variants they make, each with its own price, SKU and barcode. Changing the
 * options regenerates the variants, keeping those whose combination still exists.
 * @module admin
 */
import { PRODUCT_LIMITS } from '@zkzok/core/catalog/rules';
import { useQuery } from '@tanstack/react-query';
import { formatNumber } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  FormField,
  IconButton,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  mergeClassNames,
} from '@zkzok/ui';
import type { ProductCatalog } from '../messages.ts';
import {
  buildInventoryQueryKey,
  fetchProductStockList,
  fetchStockLocationList,
} from '../stock-api.ts';
import {
  createFormKey,
  syncVariantsWithOptions,
  type ProductForm,
  type ProductFormErrors,
  type VariantForm,
} from './form.ts';
import { TagInput } from './tag-input.tsx';

/** Props of `VariantsCard`. */
export interface VariantsCardProps {
  readonly form: ProductForm;
  readonly onChange: (form: ProductForm) => void;
  readonly errors: ProductFormErrors;
  readonly currencyLabel: string;
  readonly readOnly: boolean;
  /** Each saved variant's available units per location, read-only (P2-08); none while new. */
  readonly stock?: VariantStockColumns;
}

/** The read-only stock columns of the variants table: the store's locations and the units. */
export interface VariantStockColumns {
  readonly locations: readonly { readonly id: string; readonly name: string }[];
  /** Available units by variant id, then by location id. */
  readonly available: ReadonlyMap<string, ReadonlyMap<string, number>>;
}

/**
 * Loads a saved product's stock for the variants table: the store's locations and each
 * variant's available units there (read-only; quantities change in Inventory).
 *
 * @param storeId - The store.
 * @param productId - The product, or `null` while it is new (then nothing is loaded).
 * @returns The columns once both have loaded.
 * @see fetchProductStockList - the units.
 */
export function useVariantStockColumns(
  storeId: string,
  productId: string | null,
): VariantStockColumns | undefined {
  const locations = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'stock-locations'),
    queryFn: () => fetchStockLocationList(storeId),
    enabled: productId !== null,
  });
  const stock = useQuery({
    queryKey: buildInventoryQueryKey(storeId, 'product-stock', [productId]),
    queryFn: () => fetchProductStockList(storeId, productId ? [productId] : []),
    enabled: productId !== null,
  });
  if (!locations.data || !stock.data) return undefined;
  return {
    locations: locations.data.map((card) => ({
      id: card.location.locationId,
      name: card.location.name,
    })),
    available: new Map(
      (stock.data[0]?.variants ?? []).map((variant) => [
        variant.variantId,
        new Map(variant.levels.map((level) => [level.locationId, level.available])),
      ]),
    ),
  };
}

/**
 * The variants card.
 *
 * @param props - Form, change handler, errors, the currency's label and read-only.
 * @returns The card.
 */
export function VariantsCard({
  form,
  onChange,
  errors,
  currencyLabel,
  readOnly,
  stock,
}: VariantsCardProps): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  const tracked = form.shared.trackQuantity;
  const locations = tracked ? (stock?.locations ?? []) : [];
  const updateOptions = (options: ProductForm['options']): void => {
    onChange(syncVariantsWithOptions({ ...form, options }));
  };
  const updateVariant = (index: number, change: Partial<VariantForm>): void => {
    onChange({
      ...form,
      variants: form.variants.map((variant, at) =>
        at === index ? { ...variant, ...change } : variant,
      ),
    });
  };
  const describeError = (field: string): string | undefined => {
    const error = errors[field];
    return error ? t(`admin.productEditor.error.${error}`) : undefined;
  };
  return (
    <Card>
      <CardHeader
        title={t('admin.productEditor.variants.title')}
        description={
          form.options.length > 0
            ? t('admin.productEditor.variants.summary', {
                options: form.options
                  .map((option) => option.name)
                  .filter(Boolean)
                  .join(' × '),
                count: form.variants.length,
              })
            : t('admin.productEditor.variants.none')
        }
      />
      <CardContent className="flex flex-col gap-4">
        {form.options.map((option, index) => (
          <fieldset
            key={option.key}
            className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] sm:items-start"
          >
            <legend className="sr-only">
              {t('admin.productEditor.variants.option', { position: index + 1 })}
            </legend>
            <FormField
              label={t('admin.productEditor.variants.optionName')}
              error={describeError(`options.${String(index)}.name`)}
            >
              <Input
                value={option.name}
                placeholder={t('admin.productEditor.variants.optionNamePlaceholder')}
                maxLength={PRODUCT_LIMITS.optionTextLength}
                disabled={readOnly}
                onChange={(event) => {
                  updateOptions(
                    form.options.map((other, at) =>
                      at === index ? { ...other, name: event.target.value } : other,
                    ),
                  );
                }}
              />
            </FormField>
            <FormField
              label={t('admin.productEditor.variants.optionValues')}
              error={describeError(`options.${String(index)}.values`)}
            >
              <TagInput
                label={t('admin.productEditor.variants.optionValues')}
                placeholder={t('admin.productEditor.variants.optionValuesPlaceholder')}
                values={option.values}
                maxLength={PRODUCT_LIMITS.optionTextLength}
                maxCount={PRODUCT_LIMITS.valuesPerOption}
                disabled={readOnly}
                invalid={Boolean(errors[`options.${String(index)}.values`])}
                onChange={(values) => {
                  updateOptions(
                    form.options.map((other, at) => (at === index ? { ...other, values } : other)),
                  );
                }}
              />
            </FormField>
            {!readOnly && (
              <IconButton
                type="button"
                icon="trash"
                variant="ghost"
                className="sm:mt-6"
                label={t('admin.productEditor.variants.removeOption', {
                  name: option.name || String(index + 1),
                })}
                onClick={() => {
                  updateOptions(form.options.filter((_, at) => at !== index));
                }}
              />
            )}
          </fieldset>
        ))}
        {!readOnly && form.options.length < PRODUCT_LIMITS.options && (
          <Button
            type="button"
            variant="outline"
            icon="plus"
            className="self-start"
            onClick={() => {
              updateOptions([
                ...form.options,
                { key: createFormKey(), id: null, name: '', values: [] },
              ]);
            }}
          >
            {t('admin.productEditor.variants.addOption')}
          </Button>
        )}
        {errors['variants'] && (
          <p className="text-body-small text-destructive" role="alert">
            {t(`admin.productEditor.error.${errors['variants']}`)}
          </p>
        )}
        {form.variants.length > 0 && (
          <Table label={t('admin.productEditor.variants.title')}>
            <TableHeader>
              <TableRow>
                <TableHead>{t('admin.productEditor.variants.variant')}</TableHead>
                <TableHead>
                  {t('admin.productEditor.variants.price')} ({currencyLabel})
                </TableHead>
                <TableHead>{t('admin.productEditor.inventory.sku')}</TableHead>
                <TableHead>{t('admin.productEditor.inventory.barcode')}</TableHead>
                {tracked && <TableHead>{t('admin.productEditor.variants.alertAt')}</TableHead>}
                {locations.map((location) => (
                  <TableHead key={location.id} className="text-end">
                    <bdi>{location.name}</bdi>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {form.variants.map((variant, index) => {
                const name = variant.optionValues.join(' / ');
                const priceError = describeError(`variants.${String(index)}.priceMinor`);
                const skuError = describeError(`variants.${String(index)}.sku`);
                const lowStockError = describeError(`variants.${String(index)}.lowStockThreshold`);
                const units = variant.id ? stock?.available.get(variant.id) : undefined;
                return (
                  <TableRow key={variant.key}>
                    <TableCell className="text-body-default">
                      <bdi>{name}</bdi>
                    </TableCell>
                    <TableCell>
                      <Input
                        inputMode="decimal"
                        dir="ltr"
                        className="w-28"
                        aria-label={t('admin.productEditor.variants.priceOf', { name })}
                        aria-invalid={Boolean(priceError)}
                        title={priceError}
                        value={variant.price}
                        disabled={readOnly}
                        onChange={(event) => {
                          updateVariant(index, { price: event.target.value });
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        dir="ltr"
                        className="w-32"
                        aria-label={t('admin.productEditor.variants.skuOf', { name })}
                        aria-invalid={Boolean(skuError)}
                        title={skuError}
                        maxLength={PRODUCT_LIMITS.codeLength}
                        value={variant.sku}
                        disabled={readOnly}
                        onChange={(event) => {
                          updateVariant(index, { sku: event.target.value });
                        }}
                      />
                    </TableCell>
                    <TableCell>
                      <Input
                        dir="ltr"
                        className="w-36"
                        aria-label={t('admin.productEditor.variants.barcodeOf', { name })}
                        maxLength={PRODUCT_LIMITS.codeLength}
                        value={variant.barcode}
                        disabled={readOnly}
                        onChange={(event) => {
                          updateVariant(index, { barcode: event.target.value });
                        }}
                      />
                    </TableCell>
                    {tracked && (
                      <TableCell>
                        <Input
                          inputMode="numeric"
                          dir="ltr"
                          className="w-20"
                          aria-label={t('admin.productEditor.variants.alertAtOf', { name })}
                          aria-invalid={Boolean(lowStockError)}
                          title={lowStockError}
                          value={variant.lowStock}
                          disabled={readOnly}
                          onChange={(event) => {
                            updateVariant(index, { lowStock: event.target.value });
                          }}
                        />
                      </TableCell>
                    )}
                    {locations.map((location) => {
                      const count = units?.get(location.id) ?? 0;
                      return (
                        <TableCell
                          key={location.id}
                          className={mergeClassNames(
                            'text-end tabular-nums',
                            units && count <= Number(variant.lowStock) && 'text-destructive',
                          )}
                        >
                          {units ? formatNumber(locale, count) : '—'}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {locations.length > 0 && form.variants.length > 0 && (
          <p className="text-body-small text-muted-foreground">
            {t('admin.productEditor.variants.stockHelp')}
          </p>
        )}
        {form.variants.some(
          (_, index) =>
            errors[`variants.${String(index)}.priceMinor`] ??
            errors[`variants.${String(index)}.sku`] ??
            errors[`variants.${String(index)}.lowStockThreshold`],
        ) && (
          <p className="text-body-small text-destructive" role="alert">
            {t('admin.productEditor.variants.rowErrors')}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
