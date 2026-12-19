/**
 * The navigation menus screen (Figma 96, P3-06c): the store's menus with where each shows and
 * how many items it has, a preview of the open one, and its editor: its name and place, its
 * items (one level of children) with their links, moved by buttons, added and edited in a
 * dialog, in each store language. A save shows in the store at once.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { formatLanguageName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  FormField,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  mergeClassNames,
  useToast,
} from '@zkzok/ui';
import { useEffect, useMemo, useState } from 'react';
import { readFieldSaveError } from './catalog-shared.tsx';
import { readPageTexts } from './content-page-form.ts';
import { ListStates } from './list-screen.tsx';
import {
  convertMenuFormToInput,
  convertMenuToForm,
  createEmptyMenuForm,
  moveMenuItem,
  moveMenuItemUnder,
  readMenuItem,
  removeMenuItem,
  moveMenuItemOut,
  writeMenuItem,
  type MenuForm,
  type MenuItemForm,
  type MenuItemPath,
} from './menu-form.ts';
import { MenuItemDialog } from './menu-item-dialog.tsx';
import {
  buildMenuQueryKey,
  deleteStoreMenu,
  requestMenus,
  saveMenu,
  type MenuPlacementValue,
  type MenuRecord,
} from './menus-api.ts';
import type { OnlineStoreCatalog } from './messages.ts';
import type { OnlineStoreContext } from './online-store-api.ts';
import {
  OnlineStoreHeader,
  OnlineStoreMessages,
  useOnlineStoreAccess,
} from './online-store-pages.tsx';
import {
  ConfirmDialog,
  LeaveGuardDialog,
  submitCheckedForm,
  useLeaveGuard,
} from './product-editor/editor-chrome.tsx';
import type { ProductFormErrors } from './product-editor/form.ts';
import { readStoreIdParam } from './products-page.tsx';
import { SegmentedChoice } from './segmented-choice.tsx';

/** The places a menu may show, in the order the editor offers them. */
const PLACEMENTS: readonly MenuPlacementValue[] = ['header', 'footer', 'none'];

/** The open menu: a saved one, or a new one. */
type OpenMenu = { readonly id: string } | 'new' | null;

/**
 * Reads a text in a language, or in the store's.
 *
 * @param texts - The texts by language.
 * @param locale - The language wanted.
 * @param defaultLanguage - The store's language.
 * @returns The text, or `''`.
 */
function readMenuText(
  texts: Readonly<Partial<Record<string, string>>>,
  locale: string,
  defaultLanguage: string,
): string {
  return [texts[locale], texts[defaultLanguage]].find(Boolean) ?? '';
}

/**
 * Screen 96 with the online store's messages.
 *
 * @returns The page.
 */
export function MenusPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <MenusScreen />
    </OnlineStoreMessages>
  );
}

/**
 * The menus screen: the list and the open menu's editor.
 *
 * @returns The screen.
 */
function MenusScreen(): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const menus = useQuery({
    queryKey: buildMenuQueryKey(storeId),
    queryFn: () => requestMenus(storeId),
  });
  const [open, setOpen] = useState<OpenMenu>(null);
  const rows = menus.data ?? [];
  // The first menu opens by itself; a new one stays open until saved or left.
  const openId = open === 'new' ? undefined : open?.id;
  const current =
    open === 'new' ? null : (rows.find((menu) => menu.id === openId) ?? rows[0] ?? null);
  const editing = open === 'new' || current !== null;
  const defaultLanguage = store?.defaultLanguage ?? locale;

  const createButton = canEdit ? (
    <Button
      variant="outline"
      icon="plus"
      onClick={() => {
        setOpen('new');
      }}
    >
      {t('onlineStore.menus.create')}
    </Button>
  ) : undefined;

  return (
    <section className="flex flex-col gap-5">
      <OnlineStoreHeader storeId={storeId} store={store} action={createButton} />
      <p className="text-body-default text-muted-foreground">
        {t('onlineStore.menus.description')}
      </p>
      <ListStates
        messages="onlineStore.menus"
        failed={Boolean(menus.error)}
        loaded={menus.data !== undefined && store !== undefined}
        empty={rows.length === 0 && open !== 'new'}
        onRetry={() => {
          void menus.refetch();
        }}
        emptyIcon="layout"
        emptyAction={createButton}
      >
        <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-6">
            <Card>
              <CardHeader title={t('onlineStore.menus.list')} />
              <CardContent className="flex flex-col gap-1">
                <ul className="flex flex-col gap-1">
                  {rows.map((menu) => (
                    <li key={menu.id}>
                      <button
                        type="button"
                        aria-current={
                          open !== 'new' && current?.id === menu.id ? 'true' : undefined
                        }
                        onClick={() => {
                          setOpen({ id: menu.id });
                        }}
                        className={mergeClassNames(
                          'flex w-full flex-col items-start gap-0.5 rounded-md px-3 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          open !== 'new' && current?.id === menu.id
                            ? 'bg-accent'
                            : 'hover:bg-accent',
                        )}
                      >
                        <span className="text-label-default">
                          <bdi>
                            {readMenuText(readPageTexts(menu.title), locale, defaultLanguage) ||
                              t('onlineStore.menus.untitled')}
                          </bdi>
                        </span>
                        <span className="text-body-small text-muted-foreground">
                          {t(`onlineStore.menus.placement.${menu.placement}`)} ·{' '}
                          {t('onlineStore.menus.itemCount', {
                            count: Array.isArray(menu.items) ? menu.items.length : 0,
                          })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
            {current && <MenuPreview menu={current} defaultLanguage={defaultLanguage} />}
          </div>
          {editing && store && (
            <MenuEditor
              // A new editor per menu: each starts from its own saved state.
              key={open === 'new' ? 'new' : (current?.id ?? 'none')}
              storeId={storeId}
              store={store}
              record={open === 'new' ? null : current}
              canEdit={canEdit}
              onSaved={(menu) => {
                setOpen({ id: menu.id });
              }}
              onDeleted={() => {
                setOpen(null);
              }}
            />
          )}
        </div>
      </ListStates>
    </section>
  );
}

/**
 * A small preview of a menu's top items, as a header shows them.
 *
 * @param props - The menu and the store's language.
 * @param props.menu - The menu.
 * @param props.defaultLanguage - The store's language.
 * @returns The card.
 */
function MenuPreview({
  menu,
  defaultLanguage,
}: {
  readonly menu: MenuRecord;
  readonly defaultLanguage: string;
}): React.JSX.Element {
  const { t, locale } = useI18n<OnlineStoreCatalog>();
  const form = convertMenuToForm(menu);
  return (
    <Card>
      <CardHeader title={t('onlineStore.menus.preview')} />
      <CardContent>
        <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md border border-border bg-muted/40 p-3 text-body-small">
          {form.items.length === 0 ? (
            <span className="text-muted-foreground">{t('onlineStore.menus.previewEmpty')}</span>
          ) : (
            form.items.map((item) => (
              <span key={item.key}>
                <bdi>{readMenuText(item.title, locale, defaultLanguage)}</bdi>
              </span>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Props of `MenuEditor`. */
interface MenuEditorProps {
  readonly storeId: string;
  readonly store: OnlineStoreContext;
  /** The saved menu, or null for a new one. */
  readonly record: MenuRecord | null;
  readonly canEdit: boolean;
  readonly onSaved: (menu: MenuRecord) => void;
  readonly onDeleted: () => void;
}

/**
 * The open menu's editor.
 *
 * @param props - The store, the menu and what to do after saving or deleting.
 * @returns The editor.
 */
function MenuEditor({
  storeId,
  store,
  record,
  canEdit,
  onSaved,
  onDeleted,
}: MenuEditorProps): React.JSX.Element {
  const { t, locale: adminLocale } = useI18n<OnlineStoreCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const readOnly = !canEdit;
  const defaultLanguage = store.defaultLanguage ?? adminLocale;
  const [saved, setSaved] = useState<MenuForm>(() =>
    record ? convertMenuToForm(record) : createEmptyMenuForm(),
  );
  const [form, setForm] = useState<MenuForm>(saved);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [editLocale, setEditLocale] = useState<SupportedLocale>(defaultLanguage);
  const [dialog, setDialog] = useState<{ readonly path: MenuItemPath | null } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // The names of what links point at: the saved ones, and those chosen since.
  const [targetTitles, setTargetTitles] = useState<ReadonlyMap<string, string>>(
    () => new Map((record?.targets ?? []).map((target) => [target.id, target.title])),
  );
  useEffect(() => {
    setTargetTitles((known) => {
      const next = new Map(known);
      for (const target of record?.targets ?? []) next.set(target.id, target.title);
      return next;
    });
  }, [record]);

  const dirty = useMemo(() => JSON.stringify(saved) !== JSON.stringify(form), [saved, form]);
  const refresh = () => queryClient.invalidateQueries({ queryKey: buildMenuQueryKey(storeId) });
  const save = useMutation({
    mutationFn: (input: Parameters<typeof saveMenu>[2]) =>
      saveMenu(storeId, record?.id ?? null, input),
    onSuccess: async (menu) => {
      const next = convertMenuToForm(menu);
      setSaved(next);
      setForm(next);
      showToast({ variant: 'success', title: t('onlineStore.menus.saved') });
      await refresh();
      onSaved(menu);
    },
    onError: (error) => {
      const refusal = readFieldSaveError(error);
      if (refusal) setErrors(refusal);
      showToast({
        variant: 'error',
        title: t(refusal ? 'onlineStore.menus.error.fixFields' : 'onlineStore.menus.error.save'),
      });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteStoreMenu(storeId, record?.id ?? ''),
    onSuccess: async () => {
      setSaved(form);
      showToast({ variant: 'success', title: t('onlineStore.menus.deleted') });
      await refresh();
      onDeleted();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.menus.error.save') });
    },
  });
  const blocker = useLeaveGuard(dirty, save.isPending || remove.isPending);

  const submit = () => {
    submitCheckedForm(
      convertMenuFormToInput(form, defaultLanguage),
      setErrors,
      () => {
        // The store's titles are missing: show them in that language.
        setEditLocale(defaultLanguage);
        showToast({ variant: 'error', title: t('onlineStore.menus.error.fixFields') });
      },
      (input) => {
        save.mutate(input);
      },
    );
  };

  const formatLanguage = (language: string) => formatLanguageName(adminLocale, language);
  const nameError = errors[`title.${defaultLanguage}`];
  /**
   * Reads an item's error, if the last save named one.
   *
   * @param path - Where it sits.
   * @returns The message, or null.
   */
  const readItemError = (path: MenuItemPath): string | null => {
    const prefix =
      path.length === 2
        ? `items.${String(path[0])}.children.${String(path[1])}`
        : `items.${String(path[0])}`;
    if (errors[`${prefix}.title.${defaultLanguage}`]) {
      return t('onlineStore.menus.error.titleRequired', {
        language: formatLanguage(defaultLanguage),
      });
    }
    if (errors[`${prefix}.link.id`]) return t('onlineStore.menus.error.targetRequired');
    if (errors[`${prefix}.link.url`]) return t('onlineStore.menus.error.url');
    return null;
  };
  /**
   * Describes where an item goes: its kind, and its target's name.
   *
   * @param item - The item.
   * @returns The line.
   */
  const describeLink = (item: MenuItemForm): string => {
    const { link } = item;
    const type = t(`onlineStore.menus.link.${link.type}`);
    if (link.type === 'url') return t('onlineStore.menus.item.summary', { type, target: link.url });
    if (!('id' in link)) return type;
    return t('onlineStore.menus.item.summary', {
      type,
      target: targetTitles.get(link.id) ?? t('onlineStore.menus.item.unavailable'),
    });
  };
  const openItem = dialog?.path ? (readMenuItem(form, dialog.path) ?? null) : null;
  const openTarget =
    openItem && 'id' in openItem.link ? (targetTitles.get(openItem.link.id) ?? null) : null;

  /**
   * One item's row: its title and link, and the buttons that move, edit and remove it.
   *
   * @param item - The item.
   * @param path - Where it sits.
   * @param siblings - How many items share its level.
   * @returns The row.
   */
  const renderItem = (item: MenuItemForm, path: MenuItemPath, siblings: number) => {
    const name = readMenuText(item.title, editLocale, defaultLanguage);
    const index = path.length === 2 ? path[1] : path[0];
    const error = readItemError(path);
    return (
      <div
        className={mergeClassNames(
          'flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3',
          error ? 'border-destructive' : 'border-border',
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-label-default">
            <bdi>{name || t('onlineStore.menus.untitled')}</bdi>
          </span>
          <span className="truncate text-body-small text-muted-foreground">
            <bdi>{describeLink(item)}</bdi>
          </span>
          {error && <span className="text-body-small text-destructive">{error}</span>}
        </div>
        {!readOnly && (
          <div className="flex items-center gap-0.5">
            <IconButton
              icon="up"
              variant="ghost"
              label={t('onlineStore.menus.item.moveUp', { name })}
              disabled={index === 0}
              onClick={() => {
                setForm((previous) => moveMenuItem(previous, path, -1));
              }}
            />
            <IconButton
              icon="down"
              variant="ghost"
              label={t('onlineStore.menus.item.moveDown', { name })}
              disabled={index === siblings - 1}
              onClick={() => {
                setForm((previous) => moveMenuItem(previous, path, 1));
              }}
            />
            {path.length === 1 ? (
              <IconButton
                icon="right"
                variant="ghost"
                label={t('onlineStore.menus.item.nest', { name })}
                disabled={index === 0 || item.children.length > 0}
                onClick={() => {
                  setForm((previous) => moveMenuItemUnder(previous, path));
                }}
              />
            ) : (
              <IconButton
                icon="left"
                variant="ghost"
                label={t('onlineStore.menus.item.unnest', { name })}
                onClick={() => {
                  setForm((previous) => moveMenuItemOut(previous, path));
                }}
              />
            )}
            <Button
              variant="ghost"
              onClick={() => {
                setDialog({ path });
              }}
            >
              {t('onlineStore.menus.item.edit')}
            </Button>
            <IconButton
              icon="trash"
              variant="ghost"
              label={t('onlineStore.menus.item.remove', { name })}
              onClick={() => {
                setForm((previous) => removeMenuItem(previous, path));
              }}
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-5 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h2 className="text-heading-h5">
            <bdi>
              {readMenuText(form.title, editLocale, defaultLanguage) ||
                t(record ? 'onlineStore.menus.untitled' : 'onlineStore.menus.newMenu')}
            </bdi>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {store.languages.length > 1 && (
              <SegmentedChoice
                label={t('onlineStore.menus.language')}
                options={store.languages.map((language) => ({
                  value: language,
                  label: formatLanguage(language),
                }))}
                value={editLocale}
                onChange={setEditLocale}
              />
            )}
            {!readOnly && (
              <Button disabled={(!dirty && record !== null) || save.isPending} onClick={submit}>
                {save.isPending ? t('onlineStore.menus.saving') : t('onlineStore.menus.save')}
              </Button>
            )}
          </div>
        </div>
        {readOnly && <Alert variant="info" title={t('onlineStore.menus.readOnly')} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            label={t('onlineStore.menus.name')}
            helper={t('onlineStore.menus.nameHelp')}
            error={
              nameError
                ? t('onlineStore.menus.error.titleRequired', {
                    language: formatLanguage(defaultLanguage),
                  })
                : undefined
            }
          >
            <Input
              value={form.title[editLocale] ?? ''}
              maxLength={80}
              disabled={readOnly}
              dir="auto"
              lang={editLocale}
              onChange={(event) => {
                const value = event.target.value;
                setForm((previous) => ({
                  ...previous,
                  title: { ...previous.title, [editLocale]: value },
                }));
              }}
            />
          </FormField>
          <FormField
            label={t('onlineStore.menus.placement.label')}
            helper={t('onlineStore.menus.placement.help')}
            error={errors['placement'] ? t('onlineStore.menus.error.placement') : undefined}
          >
            <Select
              value={form.placement}
              disabled={readOnly}
              onValueChange={(value) => {
                setForm((previous) => ({ ...previous, placement: value as MenuPlacementValue }));
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PLACEMENTS.map((placement) => (
                  <SelectItem key={placement} value={placement}>
                    {t(`onlineStore.menus.placement.${placement}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-label-default">{t('onlineStore.menus.items')}</h3>
          {form.items.length === 0 ? (
            <p className="text-body-small text-muted-foreground">
              {t('onlineStore.menus.itemsEmpty')}
            </p>
          ) : (
            <ol className="flex flex-col gap-2" aria-label={t('onlineStore.menus.items')}>
              {form.items.map((item, index) => (
                <li key={item.key} className="flex flex-col gap-2">
                  {renderItem(item, [index], form.items.length)}
                  {item.children.length > 0 && (
                    <ol className="flex flex-col gap-2 ps-8">
                      {item.children.map((child, childIndex) => (
                        <li key={child.key}>
                          {renderItem(child, [index, childIndex], item.children.length)}
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              variant="outline"
              icon="plus"
              onClick={() => {
                setDialog({ path: null });
              }}
            >
              {t('onlineStore.menus.addItem')}
            </Button>
            {record && (
              <Button
                variant="ghost"
                icon="trash"
                onClick={() => {
                  setConfirmDelete(true);
                }}
              >
                {t('onlineStore.menus.delete')}
              </Button>
            )}
          </div>
        )}
      </CardContent>
      <MenuItemDialog
        open={dialog !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setDialog(null);
        }}
        storeId={storeId}
        locale={editLocale}
        defaultLanguage={defaultLanguage}
        item={openItem}
        targetTitle={openTarget}
        onSave={(item, title) => {
          if ('id' in item.link && title) {
            const id = item.link.id;
            setTargetTitles((known) => new Map(known).set(id, title));
          }
          setForm((previous) => writeMenuItem(previous, dialog?.path ?? null, item));
        }}
      />
      <LeaveGuardDialog blocker={blocker} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('onlineStore.menus.deleteDialog.title')}
        description={t('onlineStore.menus.deleteDialog.body')}
        confirmLabel={t('onlineStore.menus.deleteDialog.confirm')}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </Card>
  );
}
