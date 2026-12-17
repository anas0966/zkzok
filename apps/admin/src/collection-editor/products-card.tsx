/**
 * The collection's products card (Figma 65): for an automated collection, how many products
 * match and the first few (asked while editing, before saving); for a manual one, a search to
 * add products and the picked list to reorder or remove. The order applies to both.
 * @module admin
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { CollectionSortOrder } from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import type { SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import { Button, Card, CardContent, CardHeader, Icon, IconButton, Input } from '@zkzok/ui';
import { useState } from 'react';
import { buildProductQueryKey } from '../catalog-shared.tsx';
import {
  fetchCollectionPreview,
  type CollectionProductRecord,
  type CollectionRules,
} from '../collections-api.ts';
import { FilterSelect } from '../filter-select.tsx';
import type { ProductCatalog } from '../messages.ts';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { moveListItem } from '../product-editor/media-card.tsx';
import { fetchProductList } from '../products-api.ts';
import { useDebouncedValue } from '../products-page.tsx';
import type { CollectionForm } from './form.ts';

/** How many matching products the card shows before "+ N more". */
const PREVIEW_SIZE = 3;

/** How many search results the manual picker offers. */
const SEARCH_SIZE = 8;

/** How long typing pauses before the preview or search runs, in milliseconds. */
const QUERY_DELAY_MS = 300;

/** Props of `CollectionProductsCard`. */
export interface CollectionProductsCardProps {
  readonly storeId: string;
  readonly form: CollectionForm;
  readonly onChange: (change: Partial<CollectionForm>) => void;
  readonly readOnly: boolean;
  readonly currency: StoreCurrency;
  readonly locale: SupportedLocale;
  /** The automated collection's rules, or `null` while a condition is incomplete. */
  readonly rules: CollectionRules | null;
}

/**
 * One product row: picture, title and lowest price, with actions at the end.
 *
 * @param props - The product, the currency, and the actions.
 * @returns The row.
 */
function ProductRow({
  product,
  currency,
  locale,
  children,
}: {
  readonly product: Pick<CollectionProductRecord, 'title' | 'minPriceMinor' | 'cover'>;
  readonly currency: StoreCurrency;
  readonly locale: SupportedLocale;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <li className="flex items-center gap-3 py-2">
      <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
        {product.cover ? (
          <img
            crossOrigin="anonymous"
            src={product.cover.url}
            alt={product.cover.alt}
            className="size-full object-cover"
            loading="lazy"
          />
        ) : (
          <Icon name="image" size={16} />
        )}
      </span>
      <bdi className="min-w-0 flex-1 truncate text-body-default">{product.title}</bdi>
      <span className="text-body-default tabular-nums">
        {formatMinorAmount(locale, product.minPriceMinor, currency)}
      </span>
      {children}
    </li>
  );
}

/**
 * The products card.
 *
 * @param props - The store, the form, access, money settings and the current rules.
 * @returns The card.
 */
export function CollectionProductsCard({
  storeId,
  form,
  onChange,
  readOnly,
  currency,
  locale,
  rules,
}: CollectionProductsCardProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const automated = form.kind === 'automated';
  const settledRules = useDebouncedValue(JSON.stringify(rules), QUERY_DELAY_MS);
  const preview = useQuery({
    queryKey: buildProductQueryKey(storeId, 'collectionPreview', settledRules),
    queryFn: () =>
      fetchCollectionPreview(storeId, JSON.parse(settledRules) as CollectionRules, PREVIEW_SIZE),
    enabled: automated && settledRules !== 'null',
    placeholderData: keepPreviousData,
  });
  const [typed, setTyped] = useState('');
  const search = useDebouncedValue(typed.trim(), QUERY_DELAY_MS);
  const results = useQuery({
    queryKey: buildProductQueryKey(storeId, 'collectionSearch', search),
    queryFn: () => fetchProductList(storeId, { search, pageSize: SEARCH_SIZE }),
    enabled: !automated && search !== '',
  });
  const picked = new Set(form.products.map((product) => product.id));
  const sortOptions = (
    [
      ...(automated ? [] : ['manual']),
      'title_asc',
      'title_desc',
      'price_asc',
      'price_desc',
      'created_desc',
      'created_asc',
    ] as CollectionSortOrder[]
  ).map((order): [string, string] => [order, t(`admin.collectionEditor.sort.${order}`)]);
  const count = automated ? (preview.data?.total ?? 0) : form.products.length;

  return (
    <Card>
      <CardHeader
        title={t(
          automated
            ? 'admin.collectionEditor.products.matching'
            : 'admin.collectionEditor.products.picked',
          { count },
        )}
      >
        <div className="mt-2">
          <FilterSelect
            label={t('admin.collectionEditor.sort.label')}
            value={form.sortOrder}
            options={sortOptions}
            onChange={(sortOrder) => {
              if (!readOnly) onChange({ sortOrder: sortOrder as CollectionSortOrder });
            }}
          />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {automated ? (
          rules === null ? (
            <p className="text-body-small text-muted-foreground">
              {t('admin.collectionEditor.products.fixConditions')}
            </p>
          ) : preview.data?.total === 0 ? (
            <p className="text-body-small text-muted-foreground">
              {t('admin.collectionEditor.products.noneMatching')}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-border" aria-busy={preview.isFetching}>
                {(preview.data?.items ?? []).map((product) => (
                  <ProductRow
                    key={product.id}
                    product={product}
                    currency={currency}
                    locale={locale}
                  />
                ))}
              </ul>
              {preview.data && preview.data.total > preview.data.items.length && (
                <p className="text-body-small text-muted-foreground">
                  {t('admin.collectionEditor.products.more', {
                    count: preview.data.total - preview.data.items.length,
                  })}
                </p>
              )}
            </>
          )
        ) : (
          <>
            {!readOnly && (
              <div className="flex flex-col gap-2">
                <div className="relative">
                  <Icon
                    name="search"
                    size={16}
                    className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                  <Input
                    type="search"
                    className="ps-9"
                    aria-label={t('admin.collectionEditor.products.search')}
                    placeholder={t('admin.collectionEditor.products.search')}
                    value={typed}
                    onChange={(event) => {
                      setTyped(event.target.value);
                    }}
                  />
                </div>
                {search !== '' && (
                  <ul className="divide-y divide-border rounded-md border border-border px-3">
                    {(results.data?.items ?? []).map((product) => (
                      <ProductRow
                        key={product.id}
                        product={product}
                        currency={currency}
                        locale={locale}
                      >
                        <Button
                          type="button"
                          variant="outline"
                          disabled={picked.has(product.id)}
                          aria-label={t('admin.collectionEditor.products.add', {
                            name: product.title,
                          })}
                          onClick={() => {
                            onChange({
                              products: [
                                ...form.products,
                                {
                                  id: product.id,
                                  title: product.title,
                                  status: product.status,
                                  minPriceMinor: product.minPriceMinor,
                                  cover: product.cover,
                                },
                              ],
                            });
                          }}
                        >
                          {picked.has(product.id)
                            ? t('admin.collectionEditor.products.added')
                            : t('admin.collectionEditor.products.addShort')}
                        </Button>
                      </ProductRow>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {form.products.length === 0 ? (
              <p className="text-body-small text-muted-foreground">
                {t('admin.collectionEditor.products.nonePicked')}
              </p>
            ) : (
              <ol className="divide-y divide-border">
                {form.products.map((product, index) => (
                  <ProductRow
                    key={product.id}
                    product={product}
                    currency={currency}
                    locale={locale}
                  >
                    {!readOnly && (
                      <span className="flex shrink-0 items-center">
                        <IconButton
                          icon="up"
                          variant="ghost"
                          disabled={index === 0}
                          label={t('admin.collectionEditor.products.moveEarlier', {
                            name: product.title,
                          })}
                          onClick={() => {
                            onChange({ products: moveListItem(form.products, index, index - 1) });
                          }}
                        />
                        <IconButton
                          icon="down"
                          variant="ghost"
                          disabled={index === form.products.length - 1}
                          label={t('admin.collectionEditor.products.moveLater', {
                            name: product.title,
                          })}
                          onClick={() => {
                            onChange({ products: moveListItem(form.products, index, index + 1) });
                          }}
                        />
                        <IconButton
                          icon="x"
                          variant="ghost"
                          label={t('admin.collectionEditor.products.remove', {
                            name: product.title,
                          })}
                          onClick={() => {
                            onChange({
                              products: form.products.filter((item) => item.id !== product.id),
                            });
                          }}
                        />
                      </span>
                    )}
                  </ProductRow>
                ))}
              </ol>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
