/**
 * The search synonyms screen (Figma 97b/97c, P5-11): the store's groups of words that find
 * each other in its search, each word a chip, with when the group was last edited; a group
 * added or edited in a dialog whose words are typed one at a time, deleted from its menu or
 * in bulk. A note says what search already matches by itself (Arabic spellings of one word,
 * with or without "ال"), so only words of one meaning are added.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { formatDate } from '@zkzok/i18n';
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
  IconButton,
  TableCell,
  TableHead,
  useToast,
} from '@zkzok/ui';
import { useEffect, useId, useState } from 'react';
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
import { TagInput } from './product-editor/tag-input.tsx';
import {
  buildSynonymQueryKey,
  deleteStoreSearchSynonyms,
  requestSearchSynonyms,
  saveSearchSynonyms,
  type SearchSynonymRecord,
} from './search-synonyms-api.ts';
import { readStoreIdParam } from './store-route.ts';

/** The words a group holds and how long each is, as the platform takes them (`SYNONYM_LIMITS`). */
const WORD_LIMITS = { maxWords: 20, wordLength: 60 } as const;

/** How "last edited" is shown: the day and month. */
const DAY_FORMAT: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

/** What the dialog edits: a new group, or a saved one. */
type OpenGroup = SearchSynonymRecord | 'new' | null;

/**
 * Reads why the platform refused a group: its words, or the store's limit.
 *
 * @param error - What the save threw.
 * @returns The message key, or null for any other failure.
 */
export function readSynonymSaveError(error: unknown): 'words' | 'limit' | null {
  if (!(error instanceof GraphqlRequestError)) return null;
  if (error.code === 'LIMIT_REACHED') return 'limit';
  return error.code === 'VALIDATION' ? 'words' : null;
}

/**
 * Screen 97b with the online store's messages.
 *
 * @returns The page.
 */
export function SearchSynonymsPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <SynonymList />
    </OnlineStoreMessages>
  );
}

/**
 * A group's words as chips, in the order typed.
 *
 * @param props - The words.
 * @param props.words - The words.
 * @returns The chips.
 */
function SynonymWords({ words }: { readonly words: readonly string[] }): React.JSX.Element {
  return (
    <span className="flex flex-wrap gap-1.5">
      {words.map((word) => (
        <Badge key={word} variant="secondary">
          <bdi>{word}</bdi>
        </Badge>
      ))}
    </span>
  );
}

/**
 * The synonym groups list.
 *
 * @returns The screen.
 */
function SynonymList(): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const screen = useSelectableListScreen();
  const { selection } = screen;
  const [open, setOpen] = useState<OpenGroup>(null);

  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const list = useQuery({
    queryKey: buildSynonymQueryKey(storeId),
    queryFn: () => requestSearchSynonyms(storeId),
  });
  const rows = list.data ?? [];
  const refresh = () => queryClient.invalidateQueries({ queryKey: buildSynonymQueryKey(storeId) });
  const remove = useMutation({
    mutationFn: (ids: readonly string[]) => deleteStoreSearchSynonyms(storeId, ids),
    onSuccess: async (count) => {
      showToast({ variant: 'success', title: t('onlineStore.synonyms.bulk.deleted', { count }) });
      selection.clear();
      screen.setDeleting(null);
      await refresh();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.synonyms.error.save') });
    },
  });

  const action = canEdit ? (
    <Button
      icon="plus"
      onClick={() => {
        setOpen('new');
      }}
    >
      {t('onlineStore.synonyms.create')}
    </Button>
  ) : undefined;
  const readName = (row: SearchSynonymRecord) => row.words.join(' · ');
  const formatEdited = (row: SearchSynonymRecord) =>
    formatDate(locale, new Date(row.updatedAt), DAY_FORMAT);

  /**
   * The actions menu of one row.
   *
   * @param row - The group.
   * @returns The menu, or nothing for those who may only look.
   */
  const renderRowMenu = (row: SearchSynonymRecord): React.JSX.Element | null =>
    canEdit ? (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            icon="more"
            variant="ghost"
            label={t('onlineStore.synonyms.rowActions', { name: readName(row) })}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            icon="pencil"
            onSelect={() => {
              setOpen(row);
            }}
          >
            {t('onlineStore.synonyms.edit')}
          </DropdownMenuItem>
          <DropdownMenuItem
            icon="trash"
            destructive
            onSelect={() => {
              screen.setDeleting([row.id]);
            }}
          >
            {t('onlineStore.synonyms.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  return (
    <section className="flex flex-col gap-5">
      <OnlineStoreHeader storeId={storeId} store={store} action={action} />
      <Alert variant="info" title={t('onlineStore.synonyms.note.title')}>
        {t('onlineStore.synonyms.note.body')}
      </Alert>
      {store && !canEdit && <Alert variant="info" title={t('onlineStore.synonyms.readOnly')} />}

      {canEdit && (
        <BulkVisibilityBar screen={screen} messages="onlineStore.synonyms" pending={false} />
      )}

      <ListStates
        messages="onlineStore.synonyms"
        failed={Boolean(list.error)}
        loaded={list.data !== undefined}
        empty={rows.length === 0}
        onRetry={() => {
          void list.refetch();
        }}
        emptyIcon="search"
        emptyAction={action}
      >
        <StackedRows
          screen={screen}
          rows={rows}
          renderMenu={renderRowMenu}
          renderBody={(row) => (
            <>
              <SynonymWords words={row.words} />
              <span className="text-body-small text-muted-foreground">
                {t('onlineStore.synonyms.edited', { date: formatEdited(row) })}
              </span>
            </>
          )}
        />
        <SelectableListTable
          screen={screen}
          messages="onlineStore.synonyms"
          label={t('onlineStore.nav.search')}
          selectable={canEdit}
          rows={rows}
          readName={readName}
          headers={
            <>
              <TableHead>{t('onlineStore.synonyms.column.words')}</TableHead>
              <TableHead>{t('onlineStore.synonyms.column.edited')}</TableHead>
            </>
          }
          renderCells={(row) => (
            <>
              <TableCell>
                <SynonymWords words={row.words} />
              </TableCell>
              <TableCell className="whitespace-nowrap">{formatEdited(row)}</TableCell>
              <TableCell>{renderRowMenu(row)}</TableCell>
            </>
          )}
        />
      </ListStates>
      <p className="text-body-small text-muted-foreground">{t('onlineStore.synonyms.footer')}</p>

      <SynonymDialog
        storeId={storeId}
        group={open}
        onClose={() => {
          setOpen(null);
        }}
        onSaved={refresh}
      />
      <DeleteRowsDialog
        screen={screen}
        messages="onlineStore.synonyms"
        pending={remove.isPending}
        onConfirm={(ids) => {
          remove.mutate(ids);
        }}
      />
    </section>
  );
}

/**
 * The dialog that adds or edits a group (97c): its words typed one at a time.
 *
 * @param props - The store, the group and what to do after.
 * @param props.storeId - The store.
 * @param props.group - The saved group, `new`, or null when closed.
 * @param props.onClose - Closes the dialog.
 * @param props.onSaved - Refreshes the list.
 * @returns The dialog.
 */
function SynonymDialog({
  storeId,
  group,
  onClose,
  onSaved,
}: {
  readonly storeId: string;
  readonly group: OpenGroup;
  readonly onClose: () => void;
  readonly onSaved: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const { showToast } = useToast();
  const fieldId = useId();
  const helpId = useId();
  const [words, setWords] = useState<readonly string[]>([]);
  const [refusal, setRefusal] = useState<'words' | 'limit' | null>(null);
  const saved = group !== null && group !== 'new' ? group : null;

  // Each opening starts from the group (or none).
  useEffect(() => {
    if (group === null) return;
    setWords(saved?.words ?? []);
    setRefusal(null);
  }, [group]);

  const save = useMutation({
    mutationFn: () => saveSearchSynonyms(storeId, saved?.id ?? null, words),
    onSuccess: async () => {
      showToast({
        variant: 'success',
        title: t(saved ? 'onlineStore.synonyms.updated' : 'onlineStore.synonyms.created'),
      });
      onClose();
      await onSaved();
    },
    onError: (error) => {
      const reason = readSynonymSaveError(error);
      setRefusal(reason);
      if (!reason) showToast({ variant: 'error', title: t('onlineStore.synonyms.error.save') });
    },
  });

  return (
    <Dialog
      open={group !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t(
          saved
            ? 'onlineStore.synonyms.dialog.editTitle'
            : 'onlineStore.synonyms.dialog.createTitle',
        )}
        description={t('onlineStore.synonyms.dialog.body')}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form="synonym-form" disabled={save.isPending || words.length < 2}>
              {t('onlineStore.synonyms.dialog.save')}
            </Button>
          </>
        }
      >
        <form
          id="synonym-form"
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          {refusal === 'limit' && (
            <Alert variant="destructive" title={t('onlineStore.synonyms.error.limit')} />
          )}
          <div className="flex flex-col gap-2">
            <label htmlFor={fieldId} className="text-label-default">
              {t('onlineStore.synonyms.dialog.words')}
            </label>
            <TagInput
              id={fieldId}
              values={words}
              onChange={(next) => {
                setWords(next);
                setRefusal(null);
              }}
              label={t('onlineStore.synonyms.dialog.words')}
              placeholder={t('onlineStore.synonyms.dialog.placeholder')}
              maxLength={WORD_LIMITS.wordLength}
              maxCount={WORD_LIMITS.maxWords}
              invalid={refusal === 'words'}
              describedBy={helpId}
              removeLabel={(value) => t('onlineStore.synonyms.dialog.remove', { value })}
            />
            <p
              id={helpId}
              className={
                refusal === 'words'
                  ? 'text-body-small text-destructive'
                  : 'text-body-small text-muted-foreground'
              }
            >
              {t(
                refusal === 'words'
                  ? 'onlineStore.synonyms.error.words'
                  : 'onlineStore.synonyms.dialog.help',
              )}
            </p>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
