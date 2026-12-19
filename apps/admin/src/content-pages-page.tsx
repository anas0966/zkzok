/**
 * The content pages list (Figma 94, P3-06b): each page's title, address, template, visibility
 * and last change, with bulk show / hide and deletion, and a menu per row. On phones the rows
 * stack as cards.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { isCollectionVisible } from '@zkzok/core/catalog/rules';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  TableCell,
  TableHead,
  useToast,
} from '@zkzok/ui';
import {
  buildContentPageQueryKey,
  deleteStoreContentPages,
  requestContentPages,
  updateContentPagesPublished,
  type ContentPageRecord,
} from './content-pages-api.ts';
import {
  BulkVisibilityBar,
  DeleteRowsDialog,
  ListStates,
  SelectableListTable,
  StackedRows,
  useSelectableListScreen,
} from './list-screen.tsx';
import type { OnlineStoreCatalog } from './messages.ts';
import {
  OnlineStoreHeader,
  OnlineStoreMessages,
  useOnlineStoreAccess,
} from './online-store-pages.tsx';
import { readStoreIdParam } from './products-page.tsx';

/** Where a page stands for shoppers. */
type PageVisibility = 'visible' | 'scheduled' | 'hidden';

/**
 * Tells where a page stands for shoppers now.
 *
 * @param page - Whether it is shown and from when.
 * @returns Visible, scheduled (shown later) or hidden.
 * @see isCollectionVisible - the same rule as collections.
 */
export function readPageVisibility(
  page: Pick<ContentPageRecord, 'published' | 'publishAt'>,
): PageVisibility {
  if (!page.published) return 'hidden';
  return isCollectionVisible({
    published: true,
    publishAt: page.publishAt ? new Date(page.publishAt) : null,
  })
    ? 'visible'
    : 'scheduled';
}

/**
 * Reads a page's title in a language, or in the store's.
 *
 * @param page - The page.
 * @param locale - The language wanted.
 * @param defaultLanguage - The store's language.
 * @returns The title, or `''`.
 */
export function readPageTitle(
  page: Pick<ContentPageRecord, 'title'>,
  locale: string,
  defaultLanguage: string,
): string {
  const titles = page.title as Partial<Record<string, string>>;
  return [titles[locale], titles[defaultLanguage]].find(Boolean) ?? '';
}

/**
 * The visibility badge: visible, scheduled (with its clock) or hidden.
 *
 * @param props - The page's visibility.
 * @param props.visibility - Where it stands.
 * @returns The badge.
 */
function PageVisibilityBadge({
  visibility,
}: {
  readonly visibility: PageVisibility;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  if (visibility === 'visible') {
    return <Badge variant="success">{t('onlineStore.pages.state.visible')}</Badge>;
  }
  return visibility === 'scheduled' ? (
    <Badge variant="warning" icon="clock">
      {t('onlineStore.pages.state.scheduled')}
    </Badge>
  ) : (
    <Badge variant="outline">{t('onlineStore.pages.state.hidden')}</Badge>
  );
}

/**
 * Screen 94 with the online store's messages.
 *
 * @returns The page.
 */
export function ContentPagesPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <ContentPageList />
    </OnlineStoreMessages>
  );
}

/**
 * The pages list.
 *
 * @returns The screen.
 */
function ContentPageList(): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const screen = useSelectableListScreen();
  const { selection } = screen;

  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const list = useQuery({
    queryKey: buildContentPageQueryKey(storeId),
    queryFn: () => requestContentPages(storeId),
  });
  const rows = list.data ?? [];
  const defaultLanguage = store?.defaultLanguage ?? locale;
  const readRowTitle = (row: ContentPageRecord) =>
    readPageTitle(row, locale, defaultLanguage) || t('onlineStore.pageEditor.untitled');

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: buildContentPageQueryKey(storeId) });
  const publish = useMutation({
    mutationFn: (published: boolean) =>
      updateContentPagesPublished(storeId, [...selection.selected], published),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('onlineStore.pages.bulk.changed', { count }) });
      selection.clear();
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.pages.error.save') });
    },
  });
  const remove = useMutation({
    mutationFn: (ids: readonly string[]) => deleteStoreContentPages(storeId, ids),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('onlineStore.pages.bulk.deleted', { count }) });
      selection.clear();
      screen.setDeleting(null);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.pages.error.save') });
    },
  });

  const createButton = canEdit ? (
    <Button icon="plus" asChild>
      <Link to="/s/$storeId/online-store/pages/new" params={{ storeId }}>
        {t('onlineStore.pages.create')}
      </Link>
    </Button>
  ) : undefined;

  /**
   * The actions menu of one row.
   *
   * @param row - The page.
   * @returns The menu.
   */
  const renderRowMenu = (row: ContentPageRecord): React.JSX.Element => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          icon="more"
          variant="ghost"
          label={t('onlineStore.pages.rowActions', { name: readRowTitle(row) })}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          icon="pencil"
          onSelect={() => {
            void navigate({
              to: '/s/$storeId/online-store/pages/$pageId',
              params: { storeId, pageId: row.id },
            });
          }}
        >
          {t('onlineStore.pages.edit')}
        </DropdownMenuItem>
        {store && readPageVisibility(row) === 'visible' && (
          <DropdownMenuItem
            icon="eye"
            onSelect={() => {
              window.open(`${store.storefrontUrl}/pages/${row.handle}`, '_blank', 'noopener');
            }}
          >
            {t('onlineStore.pages.view')}
          </DropdownMenuItem>
        )}
        {canEdit && (
          <DropdownMenuItem
            icon="trash"
            destructive
            onSelect={() => {
              screen.setDeleting([row.id]);
            }}
          >
            {t('onlineStore.pages.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  /**
   * A page's title as a link to its editor.
   *
   * @param row - The page.
   * @returns The link.
   */
  const renderTitle = (row: ContentPageRecord): React.JSX.Element => (
    <Link
      to="/s/$storeId/online-store/pages/$pageId"
      params={{ storeId, pageId: row.id }}
      className="truncate text-body-default hover:underline"
    >
      <bdi>{readRowTitle(row)}</bdi>
    </Link>
  );
  const formatUpdated = (row: ContentPageRecord) =>
    formatDate(locale, new Date(row.updatedAt), { dateStyle: 'medium' });

  return (
    <section className="flex flex-col gap-5">
      <OnlineStoreHeader storeId={storeId} store={store} action={createButton} />
      <p className="text-body-default text-muted-foreground">
        {t('onlineStore.pages.description')}
      </p>

      {canEdit && (
        <BulkVisibilityBar
          screen={screen}
          messages="onlineStore.pages"
          pending={publish.isPending}
          onPublish={(published) => {
            publish.mutate(published);
          }}
        />
      )}

      <ListStates
        messages="onlineStore.pages"
        failed={Boolean(list.error)}
        loaded={list.data !== undefined}
        empty={rows.length === 0}
        onRetry={() => {
          void list.refetch();
        }}
        emptyIcon="file"
        emptyAction={createButton}
      >
        <StackedRows
          screen={screen}
          rows={rows}
          renderMenu={renderRowMenu}
          renderBody={(row) => (
            <>
              {renderTitle(row)}
              <div className="flex flex-wrap items-center gap-2 text-body-small text-muted-foreground">
                <PageVisibilityBadge visibility={readPageVisibility(row)} />
                <span dir="ltr">{t('onlineStore.pages.path', { handle: row.handle })}</span>
                <span>{formatUpdated(row)}</span>
              </div>
            </>
          )}
        />
        <SelectableListTable
          screen={screen}
          messages="onlineStore.pages"
          label={t('onlineStore.nav.pages')}
          selectable={canEdit}
          rows={rows}
          readName={readRowTitle}
          headers={
            <>
              <TableHead>{t('onlineStore.pages.column.title')}</TableHead>
              <TableHead>{t('onlineStore.pages.column.address')}</TableHead>
              <TableHead>{t('onlineStore.pages.column.template')}</TableHead>
              <TableHead>{t('onlineStore.pages.column.visibility')}</TableHead>
              <TableHead>{t('onlineStore.pages.column.updated')}</TableHead>
            </>
          }
          renderCells={(row) => (
            <>
              <TableCell>{renderTitle(row)}</TableCell>
              <TableCell className="text-body-small text-muted-foreground">
                <span dir="ltr">{t('onlineStore.pages.path', { handle: row.handle })}</span>
              </TableCell>
              <TableCell>{t('onlineStore.pages.template.page')}</TableCell>
              <TableCell>
                <PageVisibilityBadge visibility={readPageVisibility(row)} />
              </TableCell>
              <TableCell className="text-body-small text-muted-foreground">
                {formatUpdated(row)}
              </TableCell>
              <TableCell>{renderRowMenu(row)}</TableCell>
            </>
          )}
        />
      </ListStates>

      <DeleteRowsDialog
        screen={screen}
        messages="onlineStore.pages"
        pending={remove.isPending}
        onConfirm={(ids) => {
          remove.mutate(ids);
        }}
      />
    </section>
  );
}
