/**
 * The product editor (Figma 18; 218 on phones): one page to add (`/products/new`) and to
 * edit (`/products/$productId`). It holds the form, saves the product and then its images,
 * shows refusals at their field, warns before leaving with unsaved changes, and offers
 * duplicate, archive and delete. With `products: view` it opens read-only.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams } from '@tanstack/react-router';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Icon,
  IconButton,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useToast,
} from '@zkzok/ui';
import { useEffect, useMemo, useState } from 'react';
import { GraphqlRequestError } from '../graphql-client.ts';
import type { ProductCatalog } from '../messages.ts';
import { NotFoundPage } from '../pages.tsx';
import { ProductMessages } from '../product-messages.tsx';
import {
  updateProductsStatus,
  fetchCatalogFacets,
  fetchProductRecord,
  fetchProductStore,
  deleteStoreProducts,
  saveProduct,
  saveProductImages,
  type ProductInput,
  type ProductRecord,
} from '../products-api.ts';
import { buildProductQueryKey, describeProductStatus } from '../products-page.tsx';
import {
  DetailsCard,
  InventoryCard,
  OrganizationCard,
  PricingCard,
  SeoCard,
  StatusCard,
} from './cards.tsx';
import {
  convertFormToInput,
  convertProductToForm,
  createEmptyProductForm,
  findFormField,
  type ProductForm,
  type ProductFormError,
  type ProductFormErrors,
} from './form.ts';
import { MarketPricesPanel } from './market-prices-panel.tsx';
import {
  calculateTranslationPercent,
  convertTranslationToForm,
  measureTranslationProgress,
} from './translation-form.ts';
import { MediaCard, type MediaItem } from './media-card.tsx';
import { TranslationsPanel, type TranslationStatus } from './translations-panel.tsx';
import { VariantsCard } from './variants-card.tsx';

/** The editor's tabs (P2-05): the product, its translation (18b), its market prices (18c). */
type EditorTab = 'details' | 'translations' | 'markets';

/**
 * Reads a tab value from the tab bar.
 *
 * @param value - The value Radix reports.
 * @returns The tab, or `details` for anything else.
 */
function readEditorTab(value: string): EditorTab {
  return value === 'translations' || value === 'markets' ? value : 'details';
}

/** What the editor compares to tell whether something changed. */
interface EditorSnapshot {
  readonly form: ProductForm;
  readonly media: readonly MediaItem[];
}

/**
 * Turns a save refusal into the field it concerns, when the server named one.
 *
 * @param error - What the save threw.
 * @param hasOptions - Whether the product has options.
 * @returns The field and its problem, or `null` for a refusal not tied to a field.
 */
export function readSaveError(
  error: unknown,
  hasOptions: boolean,
): { readonly field: string; readonly problem: ProductFormError } | null {
  if (!(error instanceof GraphqlRequestError)) return null;
  if (error.code === 'HANDLE_TAKEN') return { field: 'handle', problem: 'handleTaken' };
  if (error.code === 'SKU_TAKEN') {
    return {
      field: findFormField(error.field ?? 'variants.0.sku', hasOptions),
      problem: 'skuTaken',
    };
  }
  if (error.code === 'VALIDATION' && error.field) {
    return { field: findFormField(error.field, hasOptions), problem: 'invalid' };
  }
  return null;
}

/**
 * The images of a saved product, as the media card edits them.
 *
 * @param product - The product.
 * @returns Its images with their alternative text.
 */
function readMediaItems(product: ProductRecord): MediaItem[] {
  return product.media.map((image) => ({ image, alt: image.alt }));
}

/**
 * Tells whether the images differ from the saved ones (order, set or text).
 *
 * @param saved - The saved images.
 * @param edited - The edited images.
 * @returns True when they must be saved.
 */
function hasMediaChanged(saved: readonly MediaItem[], edited: readonly MediaItem[]): boolean {
  return (
    saved.length !== edited.length ||
    saved.some(
      (item, index) => item.image.id !== edited[index]?.image.id || item.alt !== edited[index].alt,
    )
  );
}

/**
 * Reads the editor's address parameters: the store, and the product (none for `/new`).
 *
 * @param params - The route's parameters.
 * @returns The store id and the product id, or `null` for a new product.
 */
export function readEditorParams(params: unknown): { storeId: string; productId: string | null } {
  const record = (params ?? {}) as Record<string, unknown>;
  const storeId = typeof record['storeId'] === 'string' ? record['storeId'] : '';
  const productId = typeof record['productId'] === 'string' ? record['productId'] : null;
  return { storeId, productId };
}

/**
 * Screen 18 with the products section's messages.
 *
 * @returns The page.
 */
export function ProductEditorPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <ProductEditor />
    </ProductMessages>
  );
}

/**
 * The editor page.
 *
 * @returns The page.
 */
function ProductEditor(): React.JSX.Element {
  const { t, locale, formatNumber } = useI18n<ProductCatalog>();
  // The router imports this page, so its route types would be circular here; read and check.
  const { storeId, productId } = readEditorParams(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const facets = useQuery({
    queryKey: buildProductQueryKey(storeId, 'facets'),
    queryFn: () => fetchCatalogFacets(storeId),
  });
  const product = useQuery({
    queryKey: buildProductQueryKey(storeId, 'product', productId ?? 'new'),
    queryFn: () => fetchProductRecord(storeId, productId ?? ''),
    enabled: productId !== null,
    // A product that is not there (or not theirs) will not appear by asking again.
    retry: (count, error) =>
      !(error instanceof GraphqlRequestError && error.code === 'NOT_FOUND') && count < 3,
  });

  const currency: StoreCurrency = store.data?.defaultCurrency ?? 'USD';
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'products'),
    'edit',
  );
  const readOnly = !canEdit;

  const [saved, setSaved] = useState<EditorSnapshot | null>(null);
  const [form, setForm] = useState<ProductForm>(createEmptyProductForm);
  const [media, setMedia] = useState<readonly MediaItem[]>([]);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tab, setTab] = useState<EditorTab>('details');
  // Tabs mount on their first visit and then stay mounted (keeping unsaved changes).
  const [visited, setVisited] = useState<ReadonlySet<EditorTab>>(() => new Set(['details']));
  const [translationStatus, setTranslationStatus] = useState<TranslationStatus>({
    dirty: false,
    percent: 0,
  });
  const [marketsDirty, setMarketsDirty] = useState(false);

  // Load the saved product (or the empty form) once the store's currency is known.
  const loadedKey = productId ? `${productId}:${product.data?.updatedAt ?? ''}` : 'new';
  useEffect(() => {
    if (!store.data) return;
    if (productId && !product.data) return;
    const next: EditorSnapshot = product.data
      ? { form: convertProductToForm(product.data, currency), media: readMediaItems(product.data) }
      : { form: createEmptyProductForm(), media: [] };
    setSaved(next);
    setForm(next.form);
    setMedia(next.media);
    setErrors({});
    // Reload only when another product, or a newer save of it, arrives.
  }, [loadedKey, store.data !== undefined]);

  const dirty = useMemo(
    () =>
      saved !== null &&
      (JSON.stringify(saved.form) !== JSON.stringify(form) || hasMediaChanged(saved.media, media)),
    [saved, form, media],
  );

  const save = useMutation({
    mutationFn: async (input: ProductInput) => {
      const result = await saveProduct(storeId, productId, input);
      if (!productId ? media.length > 0 : hasMediaChanged(saved?.media ?? [], media)) {
        await saveProductImages(
          storeId,
          result.id,
          media.map((item) => ({ mediaId: item.image.id, alt: item.alt.trim() })),
        );
        return fetchProductRecord(storeId, result.id);
      }
      return result;
    },
    onSuccess: async (result) => {
      queryClient.setQueryData(buildProductQueryKey(storeId, 'product', result.id), result);
      const next = { form: convertProductToForm(result, currency), media: readMediaItems(result) };
      setSaved(next);
      setForm(next.form);
      setMedia(next.media);
      showToast({ variant: 'success', title: t('admin.productEditor.saved') });
      await queryClient.invalidateQueries({ queryKey: ['products', storeId, 'list'] });
      await queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId, 'facets') });
      if (!productId) {
        await navigate({
          to: '/s/$storeId/products/$productId',
          params: { storeId, productId: result.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      const refusal = readSaveError(error, form.options.length > 0);
      if (refusal) setErrors({ [refusal.field]: refusal.problem });
      showToast({
        variant: 'error',
        title: t(refusal ? 'admin.productEditor.error.fixFields' : 'admin.products.error.save'),
      });
    },
  });

  const submit = (): void => {
    const result = convertFormToInput(form, currency);
    if ('errors' in result) {
      setErrors(result.errors);
      showToast({ variant: 'error', title: t('admin.productEditor.error.fixFields') });
      return;
    }
    setErrors({});
    save.mutate(result.input);
  };

  const resetForm = (): void => {
    if (!saved) return;
    setForm(saved.form);
    setMedia(saved.media);
    setErrors({});
  };

  const duplicate = useMutation({
    mutationFn: async () => {
      const result = convertFormToInput(form, currency);
      if ('errors' in result) throw new Error('INVALID');
      const copy = await saveProduct(storeId, null, {
        ...result.input,
        title: t('admin.productEditor.copyTitle', { title: result.input.title }).slice(0, 255),
        handle: null,
        status: 'draft',
        options: (result.input.options ?? []).map(({ name, values }) => ({ name, values })),
        variants: result.input.variants.map((variant) => ({
          ...variant,
          id: null,
          sku: null,
          barcode: null,
        })),
      });
      if (media.length > 0) {
        await saveProductImages(
          storeId,
          copy.id,
          media.map((item) => ({ mediaId: item.image.id, alt: item.alt })),
        );
      }
      return copy;
    },
    onSuccess: async (copy) => {
      showToast({ variant: 'success', title: t('admin.productEditor.duplicated') });
      await queryClient.invalidateQueries({ queryKey: ['products', storeId, 'list'] });
      await navigate({
        to: '/s/$storeId/products/$productId',
        params: { storeId, productId: copy.id },
      });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const archive = useMutation({
    mutationFn: (status: 'archived' | 'draft') =>
      updateProductsStatus(storeId, [productId ?? ''], status),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId) });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteStoreProducts(storeId, [productId ?? '']),
    onSuccess: async () => {
      setSaved(null);
      showToast({ variant: 'success', title: t('admin.products.bulk.deleted', { count: 1 }) });
      await queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId) });
      await navigate({ to: '/s/$storeId/products', params: { storeId } });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  // Unsaved changes in any tab keep the person on the page.
  const unsaved = dirty || translationStatus.dirty || marketsDirty;
  const blocker = useBlocker({
    shouldBlockFn: () => unsaved && !save.isPending && !remove.isPending,
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });

  if (product.error instanceof GraphqlRequestError && product.error.code === 'NOT_FOUND') {
    return <NotFoundPage />;
  }
  if (store.error ?? product.error) {
    return <Alert variant="destructive" title={t('admin.productEditor.error.load')} role="alert" />;
  }
  if (!saved || !store.data) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const cardProps = {
    form,
    errors,
    readOnly,
    onChange: (change: Partial<ProductForm>) => {
      setForm((previous) => ({ ...previous, ...change }));
    },
  };
  const status = product.data ? describeProductStatus(t, product.data) : null;
  const title =
    form.title.trim() ||
    t(productId ? 'admin.productEditor.untitled' : 'admin.productEditor.newTitle');

  const details = (
    <form
      className="flex flex-col gap-6"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <DetailsCard {...cardProps} />
          <MediaCard storeId={storeId} items={media} onChange={setMedia} readOnly={readOnly} />
          <PricingCard {...cardProps} currency={currency} locale={locale} />
          <InventoryCard {...cardProps} currency={currency} locale={locale} />
          <VariantsCard
            form={form}
            errors={errors}
            readOnly={readOnly}
            currencyLabel={currency}
            onChange={setForm}
          />
          <SeoCard {...cardProps} storeAddress={store.data.address} />
        </div>
        <div className="flex flex-col gap-6">
          <StatusCard {...cardProps} />
          <OrganizationCard
            {...cardProps}
            suggestions={facets.data ?? { productTypes: [], vendors: [], tags: [] }}
          />
        </div>
      </div>

      {canEdit && (dirty || !productId) && (
        <div
          role="region"
          aria-label={t('admin.productEditor.unsaved')}
          className="fixed inset-x-0 bottom-16 z-40 flex items-center justify-end gap-3 border-t border-border bg-background p-3 md:bottom-4 md:start-auto md:end-6 md:inset-x-auto md:rounded-lg md:border md:bg-foreground md:text-background md:shadow-lg"
        >
          <span className="me-auto flex items-center gap-2 text-label-default md:me-4">
            <Icon name="info" size={16} />
            {t('admin.productEditor.unsaved')}
          </span>
          {productId && (
            <Button type="button" variant="ghost" onClick={resetForm} disabled={save.isPending}>
              {t('admin.productEditor.discard')}
            </Button>
          )}
          <Button
            type="submit"
            variant={productId ? 'outline' : 'default'}
            disabled={save.isPending}
          >
            {save.isPending ? t('admin.productEditor.saving') : t('common.save')}
          </Button>
        </div>
      )}
    </form>
  );
  // A store mid-setup has no default language or market yet; its products get no tabs.
  const { defaultLanguage, primaryMarket, languages, otherMarkets } = store.data;
  const targetLocale = languages.find((language) => language !== defaultLanguage) ?? null;
  const showTabs =
    productId !== null &&
    product.data !== undefined &&
    defaultLanguage !== null &&
    primaryMarket !== null;
  // Before the translation tab's first visit, its share comes from the saved translation.
  const translationPercent =
    visited.has('translations') || !product.data
      ? translationStatus.percent
      : calculateTranslationPercent(
          measureTranslationProgress(
            product.data,
            convertTranslationToForm(
              product.data.translations.find((item) => item.locale === targetLocale),
            ),
          ),
        );

  return (
    <div className="flex flex-col gap-6 pb-24">
      <header className="flex flex-col gap-2">
        <Link
          to="/s/$storeId/products"
          params={{ storeId }}
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.products.title')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-heading-h3">
              <bdi>{title}</bdi>
            </h1>
            {status && <Badge variant={status.variant}>{status.label}</Badge>}
          </div>
          {productId && canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton
                  icon="more"
                  variant="outline"
                  label={t('admin.productEditor.moreActions')}
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  icon="copy"
                  onSelect={() => {
                    duplicate.mutate();
                  }}
                >
                  {t('admin.productEditor.duplicate')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  icon="box"
                  onSelect={() => {
                    archive.mutate(product.data?.status === 'archived' ? 'draft' : 'archived');
                  }}
                >
                  {t(
                    product.data?.status === 'archived'
                      ? 'admin.productEditor.unarchive'
                      : 'admin.productEditor.archive',
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  icon="trash"
                  destructive
                  onSelect={() => {
                    setConfirmDelete(true);
                  }}
                >
                  {t('admin.productEditor.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {readOnly && <Alert variant="info" title={t('admin.productEditor.readOnly')} />}

      {showTabs ? (
        <Tabs
          value={tab}
          onValueChange={(value) => {
            const next = readEditorTab(value);
            setTab(next);
            setVisited((current) => new Set([...current, next]));
          }}
        >
          <TabsList
            aria-label={t('admin.productEditor.tab.label')}
            className="max-w-full overflow-x-auto"
          >
            <TabsTrigger value="details">{t('admin.productEditor.tab.details')}</TabsTrigger>
            {targetLocale && (
              <TabsTrigger value="translations">
                {t('admin.productEditor.tab.translationsProgress', {
                  code: targetLocale.toUpperCase(),
                  percent: formatNumber(translationPercent / 100, { style: 'percent' }),
                })}
              </TabsTrigger>
            )}
            <TabsTrigger value="markets">{t('admin.productEditor.tab.markets')}</TabsTrigger>
          </TabsList>
          {/* A visited tab stays mounted, so switching keeps unsaved changes. */}
          <TabsContent
            value="details"
            forceMount
            hidden={tab !== 'details'}
            className="mt-6 data-[state=inactive]:hidden"
          >
            {details}
          </TabsContent>
          {targetLocale && visited.has('translations') && (
            <TabsContent
              value="translations"
              forceMount
              hidden={tab !== 'translations'}
              className="mt-6 data-[state=inactive]:hidden"
            >
              <TranslationsPanel
                key={product.data.id}
                storeId={storeId}
                product={product.data}
                sourceLocale={defaultLanguage}
                targetLocale={targetLocale}
                readOnly={readOnly}
                onStatusChange={setTranslationStatus}
              />
            </TabsContent>
          )}
          {visited.has('markets') && (
            <TabsContent
              value="markets"
              forceMount
              hidden={tab !== 'markets'}
              className="mt-6 data-[state=inactive]:hidden"
            >
              <MarketPricesPanel
                key={product.data.id}
                storeId={storeId}
                product={product.data}
                currency={currency}
                primaryMarket={primaryMarket}
                otherMarkets={otherMarkets}
                readOnly={readOnly}
                onDirtyChange={setMarketsDirty}
              />
            </TabsContent>
          )}
        </Tabs>
      ) : (
        details
      )}

      <Dialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <DialogContent
          title={t('admin.productEditor.leave.title')}
          description={t('admin.productEditor.leave.body')}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button type="button" variant="outline" onClick={() => blocker.reset?.()}>
                {t('admin.productEditor.leave.stay')}
              </Button>
              <Button type="button" variant="destructive" onClick={() => blocker.proceed?.()}>
                {t('admin.productEditor.leave.leave')}
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          title={t('admin.products.delete.title', { count: 1 })}
          description={t('admin.products.delete.body')}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setConfirmDelete(false);
                }}
              >
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => {
                  remove.mutate();
                }}
              >
                {t('admin.products.delete.confirm', { count: 1 })}
              </Button>
            </>
          }
        />
      </Dialog>
    </div>
  );
}
