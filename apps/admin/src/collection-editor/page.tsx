/**
 * The collection editor (Figma 65): one page to create (`/products/collections/new`) and to
 * edit (`/products/collections/$collectionId`). Title and description, the type with its
 * conditions or picked products, availability on the online store, the image and the search
 * listing; saves at once, shows refusals at their field, warns before leaving with unsaved
 * changes, and deletes from the menu. With `products: view` it opens read-only.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useBlocker, useNavigate, useParams } from '@tanstack/react-router';
import { PRODUCT_LIMITS, isCollectionVisible } from '@zkzok/core/catalog/rules';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  Icon,
  IconButton,
  Input,
  Skeleton,
  useToast,
} from '@zkzok/ui';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  buildProductQueryKey,
  shouldRetryUnlessMissing,
  useCatalogStoreAccess,
} from '../catalog-shared.tsx';
import {
  deleteStoreCollections,
  fetchCollectionRecord,
  saveCollection,
  type CollectionDetailsRecord,
} from '../collections-api.ts';
import { GraphqlRequestError } from '../graphql-client.ts';
import type { ProductCatalog } from '../messages.ts';
import { NotFoundPage } from '../pages.tsx';
import { SeoCard } from '../product-editor/cards.tsx';
import {
  ConfirmDialog,
  LeaveGuardDialog,
  UnsavedChangesBar,
} from '../product-editor/editor-chrome.tsx';
import type { ProductFormErrors } from '../product-editor/form.ts';
import { MediaCard } from '../product-editor/media-card.tsx';
import { RichTextEditor } from '../product-editor/rich-text-editor.tsx';
import { ProductMessages } from '../product-messages.tsx';
import {
  convertCollectionFormToInput,
  convertCollectionToForm,
  convertConditionsToRules,
  createEmptyCollectionForm,
  type CollectionForm,
} from './form.ts';
import { CollectionProductsCard } from './products-card.tsx';
import { CollectionRulesCard } from './rules-card.tsx';

/**
 * Reads the editor's address parameters: the store, and the collection (none for `/new`).
 *
 * @param params - The route's parameters.
 * @returns The store id and the collection id, or `null` for a new collection.
 */
export function readCollectionParams(params: unknown): {
  storeId: string;
  collectionId: string | null;
} {
  const record = (params ?? {}) as Record<string, unknown>;
  return {
    storeId: typeof record['storeId'] === 'string' ? record['storeId'] : '',
    collectionId: typeof record['collectionId'] === 'string' ? record['collectionId'] : null,
  };
}

/**
 * Turns a save refusal into the field it concerns, when the server named one.
 *
 * @param error - What the save threw.
 * @returns The problems by field, or `null` for a refusal not tied to a field.
 */
function readCollectionSaveError(error: unknown): ProductFormErrors | null {
  if (!(error instanceof GraphqlRequestError)) return null;
  if (error.code === 'HANDLE_TAKEN') return { handle: 'handleTaken' };
  if (error.code === 'VALIDATION' && error.field) return { [error.field]: 'invalid' };
  return null;
}

/**
 * Screen 65 with the products section's messages.
 *
 * @returns The page.
 */
export function CollectionEditorPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <CollectionEditor />
    </ProductMessages>
  );
}

/**
 * The editor page.
 *
 * @returns The page.
 */
function CollectionEditor(): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  // The router imports this page, so its route types would be circular here; read and check.
  const { storeId, collectionId } = readCollectionParams(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const descriptionLabelId = useId();

  const { store, currency, canEdit } = useCatalogStoreAccess(storeId);
  const record = useQuery({
    queryKey: buildProductQueryKey(storeId, 'collection', collectionId ?? 'new'),
    queryFn: () => fetchCollectionRecord(storeId, collectionId ?? ''),
    enabled: collectionId !== null,
    retry: shouldRetryUnlessMissing,
  });
  const readOnly = !canEdit;
  const [saved, setSaved] = useState<CollectionForm | null>(null);
  const [form, setForm] = useState<CollectionForm>(createEmptyCollectionForm);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Load the saved collection (or the empty form) once the store's currency is known.
  const loadedKey = collectionId ? `${collectionId}:${record.data?.updatedAt ?? ''}` : 'new';
  useEffect(() => {
    if (!store.data) return;
    if (collectionId && !record.data) return;
    const next = record.data
      ? convertCollectionToForm(record.data, currency)
      : createEmptyCollectionForm();
    setSaved(next);
    setForm(next);
    setErrors({});
    // Reload only when another collection, or a newer save of it, arrives.
  }, [loadedKey, store.data !== undefined]);

  const dirty = useMemo(
    () => saved !== null && JSON.stringify(saved) !== JSON.stringify(form),
    [saved, form],
  );
  const rules = useMemo(() => {
    const result = convertConditionsToRules(form, currency);
    return 'rules' in result ? result.rules : null;
  }, [form.match, form.conditions, form.sortOrder, currency]);

  const applySaved = (result: CollectionDetailsRecord): void => {
    queryClient.setQueryData(buildProductQueryKey(storeId, 'collection', result.id), result);
    const next = convertCollectionToForm(result, currency);
    setSaved(next);
    setForm(next);
  };

  const save = useMutation({
    mutationFn: (input: Parameters<typeof saveCollection>[2]) =>
      saveCollection(storeId, collectionId, input),
    onSuccess: async (result) => {
      applySaved(result);
      showToast({ variant: 'success', title: t('admin.collectionEditor.saved') });
      await queryClient.invalidateQueries({
        queryKey: buildProductQueryKey(storeId, 'collections'),
      });
      if (!collectionId) {
        await navigate({
          to: '/s/$storeId/products/collections/$collectionId',
          params: { storeId, collectionId: result.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      const refusal = readCollectionSaveError(error);
      if (refusal) setErrors(refusal);
      showToast({
        variant: 'error',
        title: t(refusal ? 'admin.productEditor.error.fixFields' : 'admin.products.error.save'),
      });
    },
  });

  const remove = useMutation({
    mutationFn: () => deleteStoreCollections(storeId, [collectionId ?? '']),
    onSuccess: async () => {
      setSaved(null);
      showToast({ variant: 'success', title: t('admin.collections.bulk.deleted', { count: 1 }) });
      await queryClient.invalidateQueries({
        queryKey: buildProductQueryKey(storeId, 'collections'),
      });
      await navigate({ to: '/s/$storeId/products/collections', params: { storeId } });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const submit = (): void => {
    const result = convertCollectionFormToInput(form, currency);
    if ('errors' in result) {
      setErrors(result.errors);
      showToast({ variant: 'error', title: t('admin.productEditor.error.fixFields') });
      return;
    }
    setErrors({});
    save.mutate(result.input);
  };

  const blocker = useBlocker({
    shouldBlockFn: () => dirty && !save.isPending && !remove.isPending,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });

  if (record.error instanceof GraphqlRequestError && record.error.code === 'NOT_FOUND') {
    return <NotFoundPage />;
  }
  if (store.error ?? record.error) {
    return (
      <Alert variant="destructive" title={t('admin.collectionEditor.error.load')} role="alert" />
    );
  }
  if (!saved || !store.data) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <span className="sr-only">{t('common.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  const updateForm = (fields: Partial<CollectionForm>): void => {
    setForm((previous) => ({ ...previous, ...fields }));
  };
  const title =
    form.title.trim() ||
    t(collectionId ? 'admin.collectionEditor.untitled' : 'admin.collectionEditor.newTitle');
  const visible =
    record.data &&
    isCollectionVisible({
      published: record.data.published,
      publishAt: record.data.publishAt ? new Date(record.data.publishAt) : null,
    });

  return (
    <form
      className="flex flex-col gap-6 pb-24"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <header className="flex flex-col gap-2">
        <Link
          to="/s/$storeId/products/collections"
          params={{ storeId }}
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} />
          {t('admin.collections.title')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-heading-h3">
              <bdi>{title}</bdi>
            </h1>
            {record.data &&
              (visible ? (
                <Badge variant="success">{t('admin.products.status.active')}</Badge>
              ) : record.data.published ? (
                <Badge variant="warning" icon="clock">
                  {t('admin.collections.state.scheduled')}
                </Badge>
              ) : (
                <Badge variant="outline">{t('admin.collections.state.hidden')}</Badge>
              ))}
          </div>
          {collectionId && canEdit && (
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
                  icon="trash"
                  destructive
                  onSelect={() => {
                    setConfirmDelete(true);
                  }}
                >
                  {t('admin.collectionEditor.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      {readOnly && <Alert variant="info" title={t('admin.collectionEditor.readOnly')} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-4 pt-6">
              <FormField
                label={t('admin.collectionEditor.title')}
                error={
                  errors['title'] ? t(`admin.productEditor.error.${errors['title']}`) : undefined
                }
              >
                <Input
                  value={form.title}
                  maxLength={PRODUCT_LIMITS.titleLength}
                  disabled={readOnly}
                  dir="auto"
                  onChange={(event) => {
                    updateForm({ title: event.target.value });
                  }}
                />
              </FormField>
              <div className="flex flex-col gap-2">
                <span id={descriptionLabelId} className="text-label-default">
                  {t('admin.collectionEditor.description')}
                </span>
                <RichTextEditor
                  value={form.descriptionHtml}
                  labelledBy={descriptionLabelId}
                  readOnly={readOnly}
                  onChange={(descriptionHtml) => {
                    updateForm({ descriptionHtml });
                  }}
                />
              </div>
            </CardContent>
          </Card>
          <CollectionRulesCard
            form={form}
            onChange={updateForm}
            errors={errors}
            readOnly={readOnly}
            currency={currency}
          />
          <CollectionProductsCard
            storeId={storeId}
            form={form}
            onChange={updateForm}
            readOnly={readOnly}
            currency={currency}
            locale={locale}
            rules={rules}
          />
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t('admin.collectionEditor.availability.title')} />
            <CardContent className="flex flex-col gap-4">
              <Checkbox
                label={t('admin.collectionEditor.availability.onlineStore')}
                checked={form.published}
                disabled={readOnly}
                onCheckedChange={(checked) => {
                  updateForm({ published: checked === true });
                }}
              />
              <FormField
                label={t('admin.collectionEditor.availability.publishAt')}
                helper={t('admin.collectionEditor.availability.publishAtHelp')}
              >
                <Input
                  type="datetime-local"
                  value={form.publishAt}
                  disabled={readOnly || !form.published}
                  onChange={(event) => {
                    updateForm({ publishAt: event.target.value });
                  }}
                />
              </FormField>
            </CardContent>
          </Card>
          <MediaCard
            storeId={storeId}
            items={form.media}
            maxItems={1}
            title={t('admin.collectionEditor.image.title')}
            readOnly={readOnly}
            onChange={(media) => {
              updateForm({ media });
            }}
          />
          <SeoCard
            form={form}
            errors={errors}
            readOnly={readOnly}
            storeAddress={store.data.address}
            section="collections"
            onChange={updateForm}
          />
        </div>
      </div>

      {canEdit && (dirty || !collectionId) && (
        <UnsavedChangesBar
          saving={save.isPending}
          onDiscard={
            collectionId
              ? () => {
                  setForm(saved);
                  setErrors({});
                }
              : null
          }
        />
      )}
      <LeaveGuardDialog blocker={blocker} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('admin.collections.deleteDialog.title', { count: 1 })}
        description={t('admin.collections.deleteDialog.body')}
        confirmLabel={t('admin.collections.deleteDialog.confirm', { count: 1 })}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </form>
  );
}
