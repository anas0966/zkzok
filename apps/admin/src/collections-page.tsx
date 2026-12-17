/**
 * The collections list (Figma 64): each collection's image, title, visibility, product count,
 * type and conditions, with bulk show / hide and deletion, and a menu per row. On phones the
 * rows stack as cards.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  isCollectionVisible,
  isConditionValueNeeded,
  type CollectionCondition,
} from '@zkzok/core/catalog/rules';
import type { StoreCurrency } from '@zkzok/core/stores/catalog';
import { formatDate, formatList, formatNumber, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Icon,
  IconButton,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useMediaQueryMatch,
  useToast,
  WIDE_SCREEN_QUERY,
} from '@zkzok/ui';
import { useState } from 'react';
import {
  LoadErrorAlert,
  buildProductQueryKey,
  useCatalogStoreAccess,
  useRowSelection,
} from './catalog-shared.tsx';
import { CatalogNav } from './catalog-nav.tsx';
import {
  deleteStoreCollections,
  buildCollectionListQuery,
  updateCollectionsPublished,
  type CollectionRecord,
} from './collections-api.ts';
import type { ProductCatalog } from './messages.ts';
import { formatMinorAmount } from '@zkzok/core/stores/money';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';
import { ProductMessages } from './product-messages.tsx';

import { readStoreIdParam } from './products-page.tsx';

/** The admin translator. */
type Translate = ReturnType<typeof useI18n<ProductCatalog>>['t'];

/**
 * Describes one condition as a phrase: "Product tag is equal to “linen”".
 *
 * @param t - The translator.
 * @param condition - The condition (prices in minor units).
 * @param currency - The store currency, for prices.
 * @param locale - The admin's language, for prices and dates.
 * @returns The phrase.
 */
function describeCondition(
  t: Translate,
  condition: Pick<CollectionCondition, 'field' | 'operator' | 'value'>,
  currency: StoreCurrency,
  locale: SupportedLocale,
): string {
  const field = t(`admin.collections.field.${condition.field}`);
  const operator = t(`admin.collections.operator.${condition.operator}`);
  if (!isConditionValueNeeded(condition.operator)) {
    return t('admin.collections.conditionSummaryNoValue', { field, operator });
  }
  const value =
    condition.field === 'price'
      ? formatMinorAmount(locale, Number(condition.value), currency)
      : condition.field === 'created_at'
        ? formatDate(locale, new Date(`${condition.value}T00:00:00Z`), {
            dateStyle: 'medium',
            timeZone: 'UTC',
          })
        : condition.value;
  return t('admin.collections.conditionSummary', { field, operator, value });
}

/**
 * Describes a collection's conditions, or when it becomes visible (a manual collection).
 *
 * @param t - The translator.
 * @param collection - The collection.
 * @param currency - The store currency.
 * @param locale - The admin's language.
 * @returns The summary, or `null` when there is nothing to say.
 */
export function describeCollectionRules(
  t: Translate,
  collection: Pick<CollectionRecord, 'kind' | 'match' | 'conditions' | 'publishAt'>,
  currency: StoreCurrency,
  locale: SupportedLocale,
): string | null {
  if (collection.kind === 'automated') {
    return formatList(
      locale,
      collection.conditions.map((condition) => describeCondition(t, condition, currency, locale)),
      { type: collection.match === 'all' ? 'conjunction' : 'disjunction' },
    );
  }
  if (collection.publishAt && new Date(collection.publishAt) > new Date()) {
    return t('admin.collections.visibleFrom', {
      date: formatDate(locale, new Date(collection.publishAt), { dateStyle: 'medium' }),
    });
  }
  return null;
}

/**
 * The badge for a collection that shoppers cannot see now: scheduled or hidden.
 *
 * @param props - The collection.
 * @param props.collection - Its visibility.
 * @returns The badge, or nothing for a visible collection.
 */
function VisibilityBadge({
  collection,
}: {
  readonly collection: Pick<CollectionRecord, 'published' | 'publishAt'>;
}): React.JSX.Element | null {
  const { t } = useI18n<ProductCatalog>();
  const visible = isCollectionVisible({
    published: collection.published,
    publishAt: collection.publishAt ? new Date(collection.publishAt) : null,
  });
  if (visible) return null;
  return collection.published ? (
    <Badge variant="warning" icon="clock">
      {t('admin.collections.state.scheduled')}
    </Badge>
  ) : (
    <Badge variant="outline">{t('admin.collections.state.hidden')}</Badge>
  );
}

/**
 * A collection's image, or the image placeholder.
 *
 * @param props - The collection.
 * @param props.collection - Its image.
 * @returns The thumbnail.
 */
function CollectionThumbnail({
  collection,
}: {
  readonly collection: Pick<CollectionRecord, 'image'>;
}): React.JSX.Element {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
      {collection.image ? (
        <img
          crossOrigin="anonymous"
          src={collection.image.thumbnail}
          alt={collection.image.alt}
          className="size-full object-cover"
          loading="lazy"
        />
      ) : (
        <Icon name="image" size={16} />
      )}
    </span>
  );
}

/**
 * The type badge: automated (with its bolt) or manual.
 *
 * @param props - The collection.
 * @param props.collection - Its kind.
 * @returns The badge.
 */
function KindBadge({
  collection,
}: {
  readonly collection: Pick<CollectionRecord, 'kind'>;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return collection.kind === 'automated' ? (
    <Badge variant="info" icon="zap">
      {t('admin.collections.kind.automated')}
    </Badge>
  ) : (
    <Badge variant="outline">{t('admin.collections.kind.manual')}</Badge>
  );
}

/**
 * Screen 64 with the products section's messages.
 *
 * @returns The page.
 */
export function CollectionsPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <CollectionListPage />
    </ProductMessages>
  );
}

/**
 * The collections list page.
 *
 * @returns The page.
 */
function CollectionListPage(): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  // One layout for the screen; both (one hidden by CSS) only where it cannot be told.
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { selected, toggle, toggleAll, clear: clearSelection } = useRowSelection();
  const [deleting, setDeleting] = useState<readonly string[] | null>(null);

  const { currency, canEdit } = useCatalogStoreAccess(storeId);
  const list = useQuery(buildCollectionListQuery(storeId));
  const rows = list.data ?? [];

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: buildProductQueryKey(storeId, 'collections') });
  const publish = useMutation({
    mutationFn: (published: boolean) =>
      updateCollectionsPublished(storeId, [...selected], published),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('admin.collections.bulk.changed', { count }) });
      clearSelection();
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });
  const remove = useMutation({
    mutationFn: (ids: readonly string[]) => deleteStoreCollections(storeId, ids),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('admin.collections.bulk.deleted', { count }) });
      clearSelection();
      setDeleting(null);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  /**
   * The actions menu of one row.
   *
   * @param row - The collection.
   * @returns The menu.
   */
  const renderRowMenu = (row: CollectionRecord): React.JSX.Element => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          icon="more"
          variant="ghost"
          label={t('admin.collections.rowActions', { name: row.title })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          icon="pencil"
          onSelect={() => {
            void navigate({
              to: '/s/$storeId/products/collections/$collectionId',
              params: { storeId, collectionId: row.id },
            });
          }}
        >
          {t('admin.collections.edit')}
        </DropdownMenuItem>
        {canEdit && (
          <DropdownMenuItem
            icon="trash"
            destructive
            onSelect={() => {
              setDeleting([row.id]);
            }}
          >
            {t('admin.collections.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  /**
   * A collection's title as a link to its editor, with its visibility.
   *
   * @param row - The collection.
   * @returns The link.
   */
  const renderTitle = (row: CollectionRecord): React.JSX.Element => (
    <div className="flex min-w-0 items-center gap-3">
      <CollectionThumbnail collection={row} />
      <Link
        to="/s/$storeId/products/collections/$collectionId"
        params={{ storeId, collectionId: row.id }}
        className="truncate text-body-default hover:underline"
      >
        <bdi>{row.title}</bdi>
      </Link>
      <VisibilityBadge collection={row} />
    </div>
  );

  return (
    <section className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h3">{t('admin.collections.title')}</h1>
          <p className="text-body-default text-muted-foreground">
            {t('admin.collections.description')}
          </p>
        </div>
        {canEdit && (
          <Button icon="plus" asChild>
            <Link to="/s/$storeId/products/collections/new" params={{ storeId }}>
              {t('admin.collections.create')}
            </Link>
          </Button>
        )}
      </header>
      <CatalogNav storeId={storeId} current="collections" />

      {canEdit && selected.size > 0 && (
        <div
          role="region"
          aria-label={t('admin.collections.bulk.label')}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted p-2"
        >
          <span className="px-2 text-label-default">
            {t('admin.collections.bulk.selected', { count: selected.size })}
          </span>
          <Button
            variant="outline"
            disabled={publish.isPending}
            onClick={() => {
              publish.mutate(true);
            }}
          >
            {t('admin.collections.bulk.show')}
          </Button>
          <Button
            variant="outline"
            disabled={publish.isPending}
            onClick={() => {
              publish.mutate(false);
            }}
          >
            {t('admin.collections.bulk.hide')}
          </Button>
          <Button
            variant="destructive"
            icon="trash"
            onClick={() => {
              setDeleting([...selected]);
            }}
          >
            {t('admin.collections.delete')}
          </Button>
        </div>
      )}

      {list.error ? (
        <LoadErrorAlert
          title={t('admin.collections.error.load')}
          onRetry={() => {
            void list.refetch();
          }}
        />
      ) : !list.data ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <span className="sr-only">{t('common.loading')}</span>
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-14 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-border py-16">
          <EmptyState
            icon="blocks"
            title={t('admin.collections.empty.title')}
            description={t('admin.collections.empty.body')}
            actions={
              canEdit ? (
                <Button icon="plus" asChild>
                  <Link to="/s/$storeId/products/collections/new" params={{ storeId }}>
                    {t('admin.collections.create')}
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <>
          {wide !== true && (
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border md:hidden">
              {rows.map((row) => (
                <li key={row.id} className="flex items-start gap-3 p-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {renderTitle(row)}
                    <div className="flex flex-wrap items-center gap-2 ps-13 text-body-small text-muted-foreground">
                      <KindBadge collection={row} />
                      <span>
                        {t('admin.collections.productCount', { count: row.productCount })}
                      </span>
                    </div>
                  </div>
                  {renderRowMenu(row)}
                </li>
              ))}
            </ul>
          )}
          {wide !== false && (
            <div className="hidden md:block">
              <Table label={t('admin.collections.title')}>
                <TableHeader>
                  <TableRow>
                    {canEdit && (
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label={t('admin.collections.selectAll')}
                          checked={allSelected ? true : selected.size > 0 ? 'indeterminate' : false}
                          onCheckedChange={() => {
                            toggleAll(rows.map((row) => row.id));
                          }}
                        />
                      </TableHead>
                    )}
                    <TableHead>{t('admin.collections.column.collection')}</TableHead>
                    <TableHead className="text-end">
                      {t('admin.collections.column.products')}
                    </TableHead>
                    <TableHead>{t('admin.collections.column.type')}</TableHead>
                    <TableHead>{t('admin.collections.column.conditions')}</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">{t('admin.collections.edit')}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow
                      key={row.id}
                      data-state={selected.has(row.id) ? 'selected' : undefined}
                    >
                      {canEdit && (
                        <TableCell>
                          <Checkbox
                            aria-label={t('admin.collections.selectRow', { name: row.title })}
                            checked={selected.has(row.id)}
                            onCheckedChange={() => {
                              toggle(row.id);
                            }}
                          />
                        </TableCell>
                      )}
                      <TableCell>{renderTitle(row)}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {formatNumber(locale, row.productCount)}
                      </TableCell>
                      <TableCell>
                        <KindBadge collection={row} />
                      </TableCell>
                      <TableCell className="text-body-small text-muted-foreground">
                        {describeCollectionRules(t, row, currency, locale) ?? '—'}
                      </TableCell>
                      <TableCell>{renderRowMenu(row)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={t('admin.collections.deleteDialog.title', { count: deleting?.length ?? 1 })}
        description={t('admin.collections.deleteDialog.body')}
        confirmLabel={t('admin.collections.deleteDialog.confirm', { count: deleting?.length ?? 1 })}
        pending={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </section>
  );
}
