/**
 * Pieces the lists with bulk actions share (collections, P2-06; content pages, P3-06b): the
 * screen's layout and selection state, its states (cannot load, loading, empty, rows), the bar
 * of bulk actions, the wide screens' table with its selection boxes, the phones' stacked rows,
 * and the dialog that confirms deleting.
 * @module admin
 */
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Checkbox,
  EmptyState,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useMediaQueryMatch,
  WIDE_SCREEN_QUERY,
  type IconName,
} from '@zkzok/ui';
import { useState, type ReactNode } from 'react';
import { LoadErrorAlert, useRowSelection, type RowSelection } from './catalog-shared.tsx';
import type { ProductCatalog } from './messages.ts';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';

/**
 * Where a list's messages are: each list keeps the same keys under its own prefix
 * (`bulk.label`, `bulk.selected`, `bulk.show`, `bulk.hide`, `edit`, `delete`, `selectAll`,
 * `selectRow`, `error.load`, `empty.title`, `empty.body`, `deleteDialog.title|body|confirm`).
 */
export type ListMessages =
  | 'admin.billing'
  | 'admin.collections'
  | 'admin.domains'
  | 'onlineStore.pages'
  | 'onlineStore.menus'
  | 'onlineStore.redirects'
  | 'onlineStore.synonyms';

/**
 * Translates one of a list's own messages.
 *
 * @param messages - The list's prefix.
 * @returns The translator of its keys (`bulk.show`).
 */
function useListText(
  messages: ListMessages,
): (key: string, values?: Readonly<Record<string, string | number>>) => string {
  const { t } = useI18n<Record<string, string>>();
  return (key, values) => t(`${messages}.${key}`, values);
}

/** A list screen's layout and selection. */
export interface SelectableListScreen {
  /** Wide screen (table), narrow (stacked rows), or `undefined` where it cannot be told. */
  readonly wide: boolean | undefined;
  readonly selection: RowSelection;
  /** The rows waiting for "Delete" to be confirmed, or null. */
  readonly deleting: readonly string[] | null;
  readonly setDeleting: (ids: readonly string[] | null) => void;
}

/**
 * Holds a list screen's layout and selection: which rows are chosen, and which wait for their
 * deletion to be confirmed.
 *
 * @returns The state.
 * @see useRowSelection - the chosen rows.
 */
export function useSelectableListScreen(): SelectableListScreen {
  // One layout for the screen; both (one hidden by CSS) only where it cannot be told.
  const wide = useMediaQueryMatch(WIDE_SCREEN_QUERY);
  const selection = useRowSelection();
  const [deleting, setDeleting] = useState<readonly string[] | null>(null);
  return { wide, selection, deleting, setDeleting };
}

/** Props of `ListStates`. */
export interface ListStatesProps {
  /** The list's messages (`error.load`, `empty.title`, `empty.body`). */
  readonly messages: ListMessages;
  /** Whether the list could not load. */
  readonly failed: boolean;
  /** Whether it has loaded. */
  readonly loaded: boolean;
  /** Whether it loaded with no rows. */
  readonly empty: boolean;
  readonly onRetry: () => void;
  readonly emptyIcon: IconName;
  /** What the empty list offers (e.g. "Add page"), if anything. */
  readonly emptyAction?: ReactNode;
  /** The rows, once there are some. */
  readonly children: ReactNode;
}

/**
 * Shows a list's state: the alert when it cannot load, placeholders while it loads, the empty
 * state, or its rows.
 *
 * @param props - The state and the texts of each.
 * @returns The list's content.
 */
export function ListStates({
  messages,
  failed,
  loaded,
  empty,
  onRetry,
  emptyIcon,
  emptyAction,
  children,
}: ListStatesProps): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  const translateList = useListText(messages);
  if (failed) return <LoadErrorAlert title={translateList('error.load')} onRetry={onRetry} />;
  if (!loaded) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only">{t('common.loading')}</span>
        {[0, 1, 2].map((row) => (
          <Skeleton key={row} className="h-14 w-full" />
        ))}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="rounded-lg border border-border py-16">
        <EmptyState
          icon={emptyIcon}
          title={translateList('empty.title')}
          description={translateList('empty.body')}
          actions={emptyAction}
        />
      </div>
    );
  }
  return <>{children}</>;
}

/**
 * The phones' list: each row stacked as a card, its menu at the end (not drawn on a wide
 * screen).
 *
 * @param props - The list's state, the rows and how to draw each.
 * @param props.screen - The list's state (its layout).
 * @param props.rows - The rows.
 * @param props.renderBody - A row's title and details.
 * @param props.renderMenu - A row's actions menu.
 * @returns The list, or nothing on a wide screen.
 */
export function StackedRows<Row extends { readonly id: string }>({
  screen,
  rows,
  renderBody,
  renderMenu,
}: {
  readonly screen: SelectableListScreen;
  readonly rows: readonly Row[];
  readonly renderBody: (row: Row) => ReactNode;
  readonly renderMenu: (row: Row) => ReactNode;
}): React.JSX.Element | null {
  if (screen.wide === true) return null;
  return (
    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border md:hidden">
      {rows.map((row) => (
        <li key={row.id} className="flex items-start gap-3 p-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">{renderBody(row)}</div>
          {renderMenu(row)}
        </li>
      ))}
    </ul>
  );
}

/**
 * The wide screens' table: a box per row to choose it (and one for all) for those who may act
 * on them, the list's own columns, and the actions column (not drawn on a phone).
 *
 * @param props - The list's state, its rows and how to draw their cells.
 * @param props.screen - The list's state (its layout and chosen rows).
 * @param props.messages - The list's messages (`selectAll`, `selectRow`, `edit`).
 * @param props.label - The table's accessible name.
 * @param props.selectable - Whether the person may choose rows.
 * @param props.rows - The rows.
 * @param props.readName - A row's name, for its box ("Select About us").
 * @param props.headers - The list's own column headers.
 * @param props.renderCells - A row's own cells, its actions last.
 * @returns The table, or nothing on a phone.
 */
export function SelectableListTable<Row extends { readonly id: string }>({
  screen,
  messages,
  label,
  selectable,
  rows,
  readName,
  headers,
  renderCells,
}: {
  readonly screen: SelectableListScreen;
  readonly messages: ListMessages;
  readonly label: string;
  readonly selectable: boolean;
  readonly rows: readonly Row[];
  readonly readName: (row: Row) => string;
  readonly headers: ReactNode;
  readonly renderCells: (row: Row) => ReactNode;
}): React.JSX.Element | null {
  const translateList = useListText(messages);
  if (screen.wide === false) return null;
  return (
    <div className="hidden md:block">
      <Table label={label}>
        <TableHeader>
          <TableRow>
            {selectable && (
              <SelectAllTableHead
                screen={screen}
                ids={rows.map((row) => row.id)}
                messages={messages}
              />
            )}
            {headers}
            <TableHead className="w-12">
              <span className="sr-only">{translateList('edit')}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <SelectableTableRow
              key={row.id}
              messages={messages}
              selection={screen.selection}
              id={row.id}
              name={readName(row)}
              selectable={selectable}
            >
              {renderCells(row)}
            </SelectableTableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * A table row with its selection box first (only for those who may act on it).
 *
 * @param props - The row, its selection and its cells.
 * @param props.messages - The list's messages (`selectRow`).
 * @param props.selection - The list's chosen rows.
 * @param props.id - The row.
 * @param props.name - The row's name, for the box ("Select About us").
 * @param props.selectable - Whether the person may select it.
 * @param props.children - The other cells.
 * @returns The row.
 */
function SelectableTableRow({
  messages,
  selection,
  id,
  name,
  selectable,
  children,
}: {
  readonly messages: ListMessages;
  readonly selection: RowSelection;
  readonly id: string;
  readonly name: string;
  readonly selectable: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const translateList = useListText(messages);
  const selected = selection.selected.has(id);
  return (
    <TableRow data-state={selected ? 'selected' : undefined}>
      {selectable && (
        <TableCell>
          <Checkbox
            aria-label={translateList('selectRow', { name })}
            checked={selected}
            onCheckedChange={() => {
              selection.toggle(id);
            }}
          />
        </TableCell>
      )}
      {children}
    </TableRow>
  );
}

/**
 * The dialog that confirms deleting the rows waiting for it.
 *
 * @param props - The waiting rows, the list's messages and the deletion.
 * @param props.screen - The list's state (`deleting`).
 * @param props.messages - The list's messages (`deleteDialog.title|body|confirm`).
 * @param props.pending - Whether the deletion runs.
 * @param props.onConfirm - Deletes the rows.
 * @returns The dialog.
 */
export function DeleteRowsDialog({
  screen,
  messages,
  pending,
  onConfirm,
}: {
  readonly screen: SelectableListScreen;
  readonly messages: ListMessages;
  readonly pending: boolean;
  readonly onConfirm: (ids: readonly string[]) => void;
}): React.JSX.Element {
  const translateList = useListText(messages);
  const count = screen.deleting?.length ?? 1;
  return (
    <ConfirmDialog
      open={screen.deleting !== null}
      onOpenChange={(open) => {
        if (!open) screen.setDeleting(null);
      }}
      title={translateList('deleteDialog.title', { count })}
      description={translateList('deleteDialog.body')}
      confirmLabel={translateList('deleteDialog.confirm', { count })}
      pending={pending}
      onConfirm={() => {
        if (screen.deleting) onConfirm(screen.deleting);
      }}
    />
  );
}

/**
 * The bar of bulk actions on the chosen rows: show and hide (for a list whose rows have a
 * visibility), and delete (once confirmed).
 *
 * @param props - The list's state, its messages and the actions.
 * @param props.screen - The list's state (its chosen rows).
 * @param props.messages - The list's messages (`bulk.*`, `delete`).
 * @param props.pending - Whether showing or hiding runs.
 * @param props.onPublish - Shows (true) or hides (false) the chosen rows; without it, the bar
 *   offers deleting only (redirects, P3-06d).
 * @returns The bar, or nothing when no row is chosen.
 */
export function BulkVisibilityBar({
  screen,
  messages,
  pending,
  onPublish,
}: {
  readonly screen: SelectableListScreen;
  readonly messages: ListMessages;
  readonly pending: boolean;
  readonly onPublish?: (published: boolean) => void;
}): React.JSX.Element | null {
  const translateList = useListText(messages);
  const { selected } = screen.selection;
  if (selected.size === 0) return null;
  return (
    <div
      role="region"
      aria-label={translateList('bulk.label')}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted p-2"
    >
      <span className="px-2 text-label-default">
        {translateList('bulk.selected', { count: selected.size })}
      </span>
      {onPublish &&
        [true, false].map((published) => (
          <Button
            key={String(published)}
            variant="outline"
            disabled={pending}
            onClick={() => {
              onPublish(published);
            }}
          >
            {translateList(published ? 'bulk.show' : 'bulk.hide')}
          </Button>
        ))}
      <Button
        variant="destructive"
        icon="trash"
        onClick={() => {
          screen.setDeleting([...selected]);
        }}
      >
        {translateList('delete')}
      </Button>
    </div>
  );
}

/**
 * The table's first header cell: one box that chooses every row, or none.
 *
 * @param props - The list's state, its rows and its messages.
 * @param props.screen - The list's state.
 * @param props.ids - Every row.
 * @param props.messages - The list's messages (`selectAll`).
 * @returns The cell.
 */
function SelectAllTableHead({
  screen,
  ids,
  messages,
}: {
  readonly screen: SelectableListScreen;
  readonly ids: readonly string[];
  readonly messages: ListMessages;
}): React.JSX.Element {
  const translateList = useListText(messages);
  const { selected, toggleAll } = screen.selection;
  const all = ids.length > 0 && ids.every((id) => selected.has(id));
  return (
    <TableHead className="w-10">
      <Checkbox
        aria-label={translateList('selectAll')}
        checked={all ? true : selected.size > 0 ? 'indeterminate' : false}
        onCheckedChange={() => {
          toggleAll(ids);
        }}
      />
    </TableHead>
  );
}
