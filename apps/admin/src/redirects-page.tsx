/**
 * The redirects screen (Figma 97, P3-06d): each redirect's old path and target, its visits in
 * the last 30 days and where it came from (by hand, a file, or a product's changed address),
 * searched and paged; created and edited in a dialog, deleted from its menu or in bulk; a CSV
 * file imported with a report of what was added and refused; and the switch that adds a
 * redirect when a product's address changes.
 * @module admin
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { formatNumber } from '@zkzok/i18n';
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
  DropdownMenuTrigger,
  FormField,
  IconButton,
  Input,
  Switch,
  TableCell,
  TableHead,
  useToast,
} from '@zkzok/ui';
import { useDeferredValue, useEffect, useState } from 'react';
import { GraphqlRequestError } from './graphql-client.ts';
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
import {
  buildPreferencesQueryKey,
  buildRedirectQueryKey,
  deleteStoreRedirects,
  importStoreRedirects,
  requestRedirects,
  requestStorePreferences,
  saveRedirect,
  writeStorePreferences,
  type RedirectImportReport,
  type RedirectRecord,
} from './redirects-api.ts';
import { readRedirectCsv } from './redirects-csv.ts';

/** The longest path, as the platform takes it (`REDIRECT_LIMITS.pathLength`). */
const PATH_LENGTH = 2048;

/** What the redirect dialog edits: a new redirect, or a saved one. */
type OpenRedirect = RedirectRecord | 'new' | null;

/** A redirect's message key for a refused save, or null when the refusal names no field. */
type RedirectSaveError = 'from' | 'to' | 'taken' | 'limit' | null;

/**
 * Reads why the platform refused a redirect: the field at fault, a path that has one already,
 * or the store's limit.
 *
 * @param error - What the save threw.
 * @returns The message key, or null for any other failure.
 */
export function readRedirectSaveError(error: unknown): RedirectSaveError {
  if (!(error instanceof GraphqlRequestError)) return null;
  if (error.code === 'PATH_TAKEN') return 'taken';
  if (error.code === 'LIMIT_REACHED') return 'limit';
  if (error.code === 'VALIDATION') return error.field === 'to' ? 'to' : 'from';
  return null;
}

/**
 * Screen 97 with the online store's messages.
 *
 * @returns The page.
 */
export function RedirectsPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <RedirectList />
    </OnlineStoreMessages>
  );
}

/**
 * Where a redirect came from, as a badge.
 *
 * @param props - The redirect's source.
 * @param props.source - By hand, a file, or a changed address.
 * @returns The badge.
 */
function RedirectSourceBadge({
  source,
}: {
  readonly source: RedirectRecord['source'];
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  return (
    <Badge variant={source === 'automatic' ? 'secondary' : 'outline'}>
      {t(`onlineStore.redirects.source.${source}`)}
    </Badge>
  );
}

/**
 * The switch that adds a redirect when a product's address changes (saved at once).
 *
 * @param props - The store and whether the person may change it.
 * @param props.storeId - The store.
 * @param props.canEdit - Whether the person may change it.
 * @returns The card.
 */
function AutoRedirectSwitch({
  storeId,
  canEdit,
}: {
  readonly storeId: string;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const preferences = useQuery({
    queryKey: buildPreferencesQueryKey(storeId),
    queryFn: () => requestStorePreferences(storeId),
  });
  const save = useMutation({
    mutationFn: (autoRedirect: boolean) => writeStorePreferences(storeId, { autoRedirect }),
    onSuccess: (saved) => {
      queryClient.setQueryData(buildPreferencesQueryKey(storeId), saved);
      showToast({ variant: 'success', title: t('onlineStore.redirects.auto.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.redirects.error.save') });
    },
  });
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-label-default">{t('onlineStore.redirects.auto.title')}</span>
        <span className="text-body-small text-muted-foreground">
          {t('onlineStore.redirects.auto.body')}
        </span>
      </div>
      <Switch
        aria-label={t('onlineStore.redirects.auto.title')}
        checked={save.isPending ? save.variables : (preferences.data?.autoRedirect ?? true)}
        disabled={!canEdit || !preferences.data || save.isPending}
        onCheckedChange={(checked) => {
          save.mutate(checked);
        }}
      />
    </div>
  );
}

/**
 * The redirects list.
 *
 * @returns The screen.
 */
function RedirectList(): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const screen = useSelectableListScreen();
  const { selection } = screen;
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<OpenRedirect>(null);
  const [importing, setImporting] = useState(false);
  const query = useDeferredValue(search.trim());

  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const list = useQuery({
    queryKey: buildRedirectQueryKey(storeId, query, page),
    queryFn: () => requestRedirects(storeId, query, page),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.items ?? [];
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  const refresh = () => queryClient.invalidateQueries({ queryKey: buildRedirectQueryKey(storeId) });
  const remove = useMutation({
    mutationFn: (ids: readonly string[]) => deleteStoreRedirects(storeId, ids),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('onlineStore.redirects.bulk.deleted', { count }) });
      selection.clear();
      screen.setDeleting(null);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.redirects.error.save') });
    },
  });

  const actions = canEdit ? (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        icon="upload"
        onClick={() => {
          setImporting(true);
        }}
      >
        {t('onlineStore.redirects.import')}
      </Button>
      <Button
        icon="plus"
        onClick={() => {
          setOpen('new');
        }}
      >
        {t('onlineStore.redirects.create')}
      </Button>
    </div>
  ) : undefined;

  /**
   * The actions menu of one row.
   *
   * @param row - The redirect.
   * @returns The menu, or nothing for those who may only look.
   */
  const renderRowMenu = (row: RedirectRecord): React.JSX.Element | null =>
    canEdit ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon="more"
            variant="ghost"
            label={t('onlineStore.redirects.rowActions', { name: row.fromPath })}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            icon="pencil"
            onSelect={() => {
              setOpen(row);
            }}
          >
            {t('onlineStore.redirects.edit')}
          </DropdownMenuItem>
          <DropdownMenuItem
            icon="trash"
            destructive
            onSelect={() => {
              screen.setDeleting([row.id]);
            }}
          >
            {t('onlineStore.redirects.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;
  const renderPath = (path: string) => (
    <span dir="ltr" className="block truncate text-start">
      {path}
    </span>
  );
  const formatVisits = (row: RedirectRecord) =>
    t('onlineStore.redirects.visits', { count: row.visits });

  return (
    <section className="flex flex-col gap-5">
      <OnlineStoreHeader storeId={storeId} store={store} action={actions} />
      <p className="text-body-default text-muted-foreground">
        {t('onlineStore.redirects.description')}
      </p>
      {store && !canEdit && <Alert variant="info" title={t('onlineStore.redirects.readOnly')} />}
      <AutoRedirectSwitch storeId={storeId} canEdit={canEdit} />

      <Input
        type="search"
        icon="search"
        aria-label={t('onlineStore.redirects.search')}
        placeholder={t('onlineStore.redirects.search')}
        value={search}
        dir="auto"
        className="md:max-w-sm"
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(1);
        }}
      />

      {canEdit && (
        <BulkVisibilityBar screen={screen} messages="onlineStore.redirects" pending={false} />
      )}

      <ListStates
        messages="onlineStore.redirects"
        failed={Boolean(list.error)}
        loaded={list.data !== undefined}
        empty={rows.length === 0 && query === ''}
        onRetry={() => {
          void list.refetch();
        }}
        emptyIcon="link"
        emptyAction={actions}
      >
        {rows.length === 0 ? (
          <p className="py-8 text-center text-body-default text-muted-foreground">
            {t('onlineStore.redirects.noMatch')}
          </p>
        ) : (
          <>
            <StackedRows
              screen={screen}
              rows={rows}
              renderMenu={renderRowMenu}
              renderBody={(row) => (
                <>
                  <span className="text-body-default">{renderPath(row.fromPath)}</span>
                  <span className="text-body-small text-muted-foreground">
                    {renderPath(row.toPath)}
                  </span>
                  <div className="flex flex-wrap items-center gap-2 text-body-small text-muted-foreground">
                    <RedirectSourceBadge source={row.source} />
                    <span>{formatVisits(row)}</span>
                  </div>
                </>
              )}
            />
            <SelectableListTable
              screen={screen}
              messages="onlineStore.redirects"
              label={t('onlineStore.nav.redirects')}
              selectable={canEdit}
              rows={rows}
              readName={(row) => row.fromPath}
              headers={
                <>
                  <TableHead>{t('onlineStore.redirects.column.from')}</TableHead>
                  <TableHead>{t('onlineStore.redirects.column.to')}</TableHead>
                  <TableHead>{t('onlineStore.redirects.column.visits')}</TableHead>
                  <TableHead>{t('onlineStore.redirects.column.source')}</TableHead>
                </>
              }
              renderCells={(row) => (
                <>
                  <TableCell className="max-w-64">{renderPath(row.fromPath)}</TableCell>
                  <TableCell className="max-w-64 text-muted-foreground">
                    {renderPath(row.toPath)}
                  </TableCell>
                  <TableCell className="tabular-nums">{formatNumber(locale, row.visits)}</TableCell>
                  <TableCell>
                    <RedirectSourceBadge source={row.source} />
                  </TableCell>
                  <TableCell>{renderRowMenu(row)}</TableCell>
                </>
              )}
            />
          </>
        )}
        {pages > 1 && (
          <nav
            className="flex items-center justify-between gap-3"
            aria-label={t('onlineStore.nav.redirects')}
          >
            <Button
              variant="outline"
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
              }}
            >
              {t('onlineStore.redirects.previous')}
            </Button>
            <span className="text-body-small text-muted-foreground">
              {t('onlineStore.redirects.page', { page, pages })}
            </span>
            <Button
              variant="outline"
              disabled={page >= pages}
              onClick={() => {
                setPage(page + 1);
              }}
            >
              {t('onlineStore.redirects.next')}
            </Button>
          </nav>
        )}
      </ListStates>

      <RedirectDialog
        storeId={storeId}
        redirect={open}
        onClose={() => {
          setOpen(null);
        }}
        onSaved={refresh}
      />
      <RedirectImportDialog
        storeId={storeId}
        open={importing}
        onOpenChange={setImporting}
        onImported={refresh}
      />
      <DeleteRowsDialog
        screen={screen}
        messages="onlineStore.redirects"
        pending={remove.isPending}
        onConfirm={(ids) => {
          remove.mutate(ids);
        }}
      />
    </section>
  );
}

/**
 * The dialog that creates or edits a redirect.
 *
 * @param props - The store, the redirect and what to do after.
 * @param props.storeId - The store.
 * @param props.redirect - The saved redirect, `new`, or null when closed.
 * @param props.onClose - Closes the dialog.
 * @param props.onSaved - Refreshes the list.
 * @returns The dialog.
 */
function RedirectDialog({
  storeId,
  redirect,
  onClose,
  onSaved,
}: {
  readonly storeId: string;
  readonly redirect: OpenRedirect;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const { showToast } = useToast();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [refusal, setRefusal] = useState<RedirectSaveError>(null);
  const saved = redirect !== null && redirect !== 'new' ? redirect : null;

  // Each opening starts from the redirect (or a blank one).
  useEffect(() => {
    if (redirect === null) return;
    setFrom(saved?.fromPath ?? '');
    setTo(saved?.toPath ?? '');
    setRefusal(null);
  }, [redirect]);

  const save = useMutation({
    mutationFn: () => saveRedirect(storeId, saved?.id ?? null, { from, to }),
    onSuccess: async () => {
      showToast({
        variant: 'success',
        title: t(saved ? 'onlineStore.redirects.updated' : 'onlineStore.redirects.created'),
      });
      onClose();
      await onSaved();
    },
    onError: (error) => {
      const reason = readRedirectSaveError(error);
      setRefusal(reason);
      if (!reason) showToast({ variant: 'error', title: t('onlineStore.redirects.error.save') });
    },
  });
  const fromError = refusal === 'from' || refusal === 'taken' ? refusal : null;

  return (
    <Dialog
      open={redirect !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t(
          saved
            ? 'onlineStore.redirects.dialog.editTitle'
            : 'onlineStore.redirects.dialog.createTitle',
        )}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="redirect-form"
              disabled={save.isPending || from.trim() === '' || to.trim() === ''}
            >
              {t('onlineStore.redirects.dialog.save')}
            </Button>
          </>
        }
      >
        <form
          id="redirect-form"
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          {refusal === 'limit' && (
            <Alert variant="destructive" title={t('onlineStore.redirects.error.limit')} />
          )}
          <FormField
            label={t('onlineStore.redirects.dialog.from')}
            helper={t('onlineStore.redirects.dialog.fromHelp')}
            error={fromError ? t(`onlineStore.redirects.error.${fromError}`) : undefined}
          >
            <Input
              value={from}
              maxLength={PATH_LENGTH}
              dir="ltr"
              onChange={(event) => {
                setFrom(event.target.value);
              }}
            />
          </FormField>
          <FormField
            label={t('onlineStore.redirects.dialog.to')}
            helper={t('onlineStore.redirects.dialog.toHelp')}
            error={refusal === 'to' ? t('onlineStore.redirects.error.to') : undefined}
          >
            <Input
              value={to}
              maxLength={PATH_LENGTH}
              dir="ltr"
              onChange={(event) => {
                setTo(event.target.value);
              }}
            />
          </FormField>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The dialog that imports a CSV file of redirects, then reports what was added, updated and
 * refused (with the file's line of each refused row).
 *
 * @param props - The store, whether it is open, and what to do after.
 * @param props.storeId - The store.
 * @param props.open - Whether it is open.
 * @param props.onOpenChange - Opens or closes it.
 * @param props.onImported - Refreshes the list.
 * @returns The dialog.
 * @see readRedirectCsv - the file's rows.
 */
function RedirectImportDialog({
  storeId,
  open,
  onOpenChange,
  onImported,
}: {
  readonly storeId: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onImported: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const [problem, setProblem] = useState<'empty' | 'tooMany' | 'unreadable' | 'limit' | null>(null);
  const [report, setReport] = useState<{
    readonly result: RedirectImportReport;
    readonly lineOffset: number;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setProblem(null);
    setReport(null);
  }, [open]);

  const run = useMutation({
    mutationFn: async (file: File) => {
      const read = readRedirectCsv(await file.text());
      if (read.problem) {
        setProblem(read.problem);
        return null;
      }
      return {
        result: await importStoreRedirects(storeId, read.rows),
        lineOffset: read.lineOffset,
      };
    },
    onSuccess: async (done) => {
      if (!done) return;
      setReport(done);
      await onImported();
    },
    onError: (error) => {
      setProblem(
        error instanceof GraphqlRequestError && error.code === 'LIMIT_REACHED'
          ? 'limit'
          : 'unreadable',
      );
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={t('onlineStore.redirects.importDialog.title')}
        description={t('onlineStore.redirects.importDialog.body')}
        closeLabel={t('common.close')}
        footer={
          <Button
            type="button"
            variant={report ? 'default' : 'outline'}
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t(report ? 'onlineStore.redirects.importDialog.done' : 'common.cancel')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          {problem && (
            <Alert
              variant="destructive"
              title={t(
                problem === 'limit'
                  ? 'onlineStore.redirects.error.limit'
                  : `onlineStore.redirects.importDialog.${problem}`,
              )}
            />
          )}
          {report ? (
            <div className="flex flex-col gap-2" role="status">
              <p className="text-body-default">
                {t('onlineStore.redirects.importDialog.report', {
                  created: report.result.created,
                  updated: report.result.updated,
                })}
              </p>
              <p className="text-body-small text-muted-foreground">
                {t('onlineStore.redirects.importDialog.refused', {
                  count: report.result.refused.length,
                })}
              </p>
              {report.result.refused.length > 0 && (
                <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-body-small">
                  {report.result.refused.map((row) => (
                    <li key={row.line}>
                      {t('onlineStore.redirects.importDialog.refusedRow', {
                        line: row.line + report.lineOffset,
                        field: row.field,
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <FormField label={t('onlineStore.redirects.importDialog.file')}>
              <Input
                type="file"
                accept=".csv,text/csv"
                disabled={run.isPending}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  setProblem(null);
                  if (file) run.mutate(file);
                  event.target.value = '';
                }}
              />
            </FormField>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
