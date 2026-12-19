/**
 * The content page editor (P3-06b, on the layout of Figma 95 without the blog and AI): its
 * title and content in each store language, its visibility and schedule, and its search
 * listing with its address. "Preview" opens the page in the store with a theme preview token
 * (ADR-0022), hidden or not; "View" opens a visible one.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { formatLanguageName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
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
  useToast,
} from '@zkzok/ui';
import { useEffect, useId, useMemo, useState } from 'react';
import {
  isRecordMissing,
  readFieldSaveError,
  shouldRetryUnlessMissing,
} from './catalog-shared.tsx';
import {
  convertContentPageFormToInput,
  convertContentPageToForm,
  createEmptyContentPageForm,
  readContentPageText,
  writeContentPageText,
  type ContentPageForm,
} from './content-page-form.ts';
import {
  buildContentPageQueryKey,
  deleteStoreContentPages,
  requestContentPage,
  saveContentPage,
} from './content-pages-api.ts';
import { readPageVisibility } from './content-pages-page.tsx';
import type { OnlineStoreCatalog } from './messages.ts';
import { createThemePreviewUrl } from './online-store-api.ts';
import { OnlineStoreMessages, useOnlineStoreAccess } from './online-store-pages.tsx';
import { SeoCard } from './product-editor/cards.tsx';
import {
  ConfirmDialog,
  EditorLoadState,
  LeaveGuardDialog,
  submitCheckedForm,
  UnsavedChangesBar,
  useLeaveGuard,
} from './product-editor/editor-chrome.tsx';
import type { ProductFormErrors } from './product-editor/form.ts';
import { RichTextEditor } from './product-editor/rich-text-editor.tsx';
import { ProductMessages } from './product-messages.tsx';

/** The longest page title, as the platform takes it (`PAGE_LIMITS.titleLength`). */
const TITLE_LENGTH = 255;

/**
 * Reads the editor's address parameters: the store, and the page (none for `/new`).
 *
 * @param params - The route's parameters.
 * @returns The store id and the page id, or `null` for a new page.
 */
export function readContentPageParams(params: unknown): {
  storeId: string;
  pageId: string | null;
} {
  const record = (params ?? {}) as Record<string, unknown>;
  const storeId = typeof record['storeId'] === 'string' ? record['storeId'] : '';
  const pageId = typeof record['pageId'] === 'string' ? record['pageId'] : null;
  return { storeId, pageId };
}

/**
 * The editor with the online store's and the editors' shared messages (the unsaved bar, the
 * rich text toolbar and the search listing come from the product editor).
 *
 * @returns The page.
 */
export function ContentPageEditorPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <OnlineStoreMessages>
        <ContentPageEditor />
      </OnlineStoreMessages>
    </ProductMessages>
  );
}

/**
 * The editor page.
 *
 * @returns The page.
 */
function ContentPageEditor(): React.JSX.Element {
  const { t, locale: adminLocale } = useI18n<OnlineStoreCatalog>();
  // The router imports this page, so its route types would be circular here; read and check.
  const { storeId, pageId } = readContentPageParams(useParams({ strict: false }) as unknown);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const contentLabelId = useId();

  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const record = useQuery({
    queryKey: buildContentPageQueryKey(storeId, pageId ?? 'new'),
    queryFn: () => requestContentPage(storeId, pageId ?? ''),
    enabled: pageId !== null,
    retry: shouldRetryUnlessMissing,
  });
  const readOnly = !canEdit;
  const [saved, setSaved] = useState<ContentPageForm | null>(null);
  const [form, setForm] = useState<ContentPageForm>(createEmptyContentPageForm);
  const [errors, setErrors] = useState<ProductFormErrors>({});
  const [editLocale, setEditLocale] = useState<SupportedLocale | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Load the saved page (or the empty form) once the store is known.
  const loadedKey = pageId ? `${pageId}:${record.data?.updatedAt ?? ''}` : 'new';
  useEffect(() => {
    if (!store) return;
    if (pageId && !record.data) return;
    const next = record.data ? convertContentPageToForm(record.data) : createEmptyContentPageForm();
    setSaved(next);
    setForm(next);
    setErrors({});
    // Reload only when another page, or a newer save of it, arrives.
  }, [loadedKey, store !== undefined && store !== null]);

  const dirty = useMemo(
    () => saved !== null && JSON.stringify(saved) !== JSON.stringify(form),
    [saved, form],
  );
  const defaultLanguage = store?.defaultLanguage ?? adminLocale;
  const languages = store?.languages ?? [defaultLanguage];
  const locale = editLocale ?? defaultLanguage;

  const save = useMutation({
    mutationFn: (input: Parameters<typeof saveContentPage>[2]) =>
      saveContentPage(storeId, pageId, input),
    onSuccess: async (result) => {
      queryClient.setQueryData(buildContentPageQueryKey(storeId, result.id), result);
      const next = convertContentPageToForm(result);
      setSaved(next);
      setForm(next);
      showToast({ variant: 'success', title: t('onlineStore.pageEditor.saved') });
      await queryClient.invalidateQueries({ queryKey: buildContentPageQueryKey(storeId) });
      if (!pageId) {
        await navigate({
          to: '/s/$storeId/online-store/pages/$pageId',
          params: { storeId, pageId: result.id },
          replace: true,
        });
      }
    },
    onError: (error) => {
      const refusal = readFieldSaveError(error);
      if (refusal) setErrors(refusal);
      showToast({
        variant: 'error',
        title: t(
          refusal ? 'onlineStore.pageEditor.error.fixFields' : 'onlineStore.pageEditor.error.save',
        ),
      });
    },
  });
  const remove = useMutation({
    mutationFn: () => deleteStoreContentPages(storeId, [pageId ?? '']),
    onSuccess: async () => {
      setSaved(null);
      showToast({ variant: 'success', title: t('onlineStore.pages.bulk.deleted', { count: 1 }) });
      await queryClient.invalidateQueries({ queryKey: buildContentPageQueryKey(storeId) });
      await navigate({ to: '/s/$storeId/online-store/pages', params: { storeId } });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.pages.error.save') });
    },
  });
  const preview = useMutation({
    mutationFn: () =>
      createThemePreviewUrl(
        storeId,
        store?.storefrontUrl ?? '',
        `${locale === defaultLanguage ? '' : `/${locale}`}/pages/${record.data?.handle ?? ''}`,
      ),
    onSuccess: (url) => {
      window.open(url, '_blank', 'noopener');
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.pageEditor.error.save') });
    },
  });

  const submit = (): void => {
    submitCheckedForm(
      convertContentPageFormToInput(form, defaultLanguage),
      setErrors,
      () => {
        // The store's title is missing: show it in that language.
        setEditLocale(null);
        showToast({ variant: 'error', title: t('onlineStore.pageEditor.error.fixFields') });
      },
      (input) => {
        save.mutate(input);
      },
    );
  };

  const blocker = useLeaveGuard(dirty, save.isPending || remove.isPending);

  if (!saved || !store || record.error) {
    return (
      <EditorLoadState
        missing={isRecordMissing(record.error)}
        failed={store === null || Boolean(record.error)}
        errorTitle={t('onlineStore.pageEditor.error.load')}
      />
    );
  }

  const writeText = (field: Parameters<typeof writeContentPageText>[1], value: string) => {
    setForm((previous) => writeContentPageText(previous, field, locale, value));
  };
  const titleText = readContentPageText(form, 'title', locale);
  const heading =
    titleText.trim() ||
    readContentPageText(form, 'title', defaultLanguage).trim() ||
    t(pageId ? 'onlineStore.pageEditor.untitled' : 'onlineStore.pageEditor.newTitle');
  const visibility = record.data ? readPageVisibility(record.data) : null;
  const titleError = errors[`title.${locale}`];
  const formatLanguage = (language: string) => formatLanguageName(adminLocale, language);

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
          to="/s/$storeId/online-store/pages"
          params={{ storeId }}
          className="inline-flex items-center gap-1 self-start text-body-small text-muted-foreground hover:text-foreground"
        >
          <Icon name="left" size={16} className="icon--directional" />
          {t('onlineStore.nav.pages')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-heading-h3">
              <bdi>{heading}</bdi>
            </h1>
            {visibility && (
              <Badge
                variant={
                  visibility === 'visible'
                    ? 'success'
                    : visibility === 'scheduled'
                      ? 'warning'
                      : 'outline'
                }
              >
                {t(`onlineStore.pages.state.${visibility}`)}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {record.data && visibility === 'visible' && (
              <Button variant="outline" icon="ext" asChild>
                <a
                  href={`${store.storefrontUrl}/pages/${record.data.handle}`}
                  target="_blank"
                  rel="noopener"
                >
                  {t('onlineStore.pageEditor.view')}
                </a>
              </Button>
            )}
            {record.data && (
              <Button
                variant="outline"
                icon="eye"
                disabled={preview.isPending}
                onClick={() => {
                  preview.mutate();
                }}
              >
                {t('onlineStore.pageEditor.preview')}
              </Button>
            )}
            {pageId && canEdit && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    icon="more"
                    variant="outline"
                    label={t('onlineStore.pages.rowActions', { name: heading })}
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
                    {t('onlineStore.pageEditor.delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </header>

      {readOnly && <Alert variant="info" title={t('onlineStore.pageEditor.readOnly')} />}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardContent className="flex flex-col gap-4 pt-6">
              {languages.length > 1 && (
                <div className="flex flex-col gap-2">
                  <div
                    role="radiogroup"
                    aria-label={t('onlineStore.pageEditor.language')}
                    className="flex self-start rounded-md bg-muted p-0.5"
                  >
                    {languages.map((language) => (
                      <button
                        key={language}
                        type="button"
                        role="radio"
                        aria-checked={language === locale}
                        onClick={() => {
                          setEditLocale(language);
                        }}
                        className={
                          language === locale
                            ? 'rounded bg-background px-3 py-1 text-label-small text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring'
                            : 'rounded px-3 py-1 text-label-small text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                        }
                      >
                        {formatLanguage(language)}
                      </button>
                    ))}
                  </div>
                  <span className="text-body-small text-muted-foreground">
                    {t('onlineStore.pageEditor.languageHint')}
                  </span>
                </div>
              )}
              <FormField
                label={t('onlineStore.pageEditor.title')}
                error={
                  titleError
                    ? t('onlineStore.pageEditor.error.titleRequired', {
                        language: formatLanguage(defaultLanguage),
                      })
                    : undefined
                }
              >
                <Input
                  value={titleText}
                  maxLength={TITLE_LENGTH}
                  disabled={readOnly}
                  dir="auto"
                  lang={locale}
                  onChange={(event) => {
                    writeText('title', event.target.value);
                  }}
                />
              </FormField>
              <div className="flex flex-col gap-2">
                <span id={contentLabelId} className="text-label-default">
                  {t('onlineStore.pageEditor.content')}
                </span>
                <RichTextEditor
                  // A new editor per language: each language has its own document.
                  key={locale}
                  value={readContentPageText(form, 'bodyHtml', locale)}
                  labelledBy={contentLabelId}
                  readOnly={readOnly}
                  onChange={(html) => {
                    writeText('bodyHtml', html);
                  }}
                />
              </div>
            </CardContent>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title={t('onlineStore.pageEditor.visibility.title')} />
            <CardContent className="flex flex-col gap-4">
              <Checkbox
                label={t('onlineStore.pageEditor.visibility.visible')}
                checked={form.published}
                disabled={readOnly}
                onCheckedChange={(checked) => {
                  setForm((previous) => ({ ...previous, published: checked === true }));
                }}
              />
              <FormField
                label={t('onlineStore.pageEditor.visibility.publishAt')}
                helper={t('onlineStore.pageEditor.visibility.publishAtHelp')}
              >
                <Input
                  type="datetime-local"
                  value={form.publishAt}
                  disabled={readOnly || !form.published}
                  onChange={(event) => {
                    const publishAt = event.target.value;
                    setForm((previous) => ({ ...previous, publishAt }));
                  }}
                />
              </FormField>
            </CardContent>
          </Card>
          <SeoCard
            form={{
              title: titleText,
              descriptionHtml: readContentPageText(form, 'bodyHtml', locale),
              seoTitle: readContentPageText(form, 'seoTitle', locale),
              seoDescription: readContentPageText(form, 'seoDescription', locale),
              handle: form.handle,
            }}
            errors={{
              ...(errors['handle'] ? { handle: errors['handle'] } : {}),
              ...(errors[`seoTitle.${locale}`] ? { seoTitle: 'invalid' as const } : {}),
              ...(errors[`seoDescription.${locale}`] ? { seoDescription: 'invalid' as const } : {}),
            }}
            readOnly={readOnly}
            storeAddress={store.address}
            section="pages"
            untitledLabel={t('onlineStore.pageEditor.untitled')}
            onChange={(change) => {
              if (change.seoTitle !== undefined) writeText('seoTitle', change.seoTitle);
              if (change.seoDescription !== undefined) {
                writeText('seoDescription', change.seoDescription);
              }
              if (change.handle !== undefined) {
                const handle = change.handle;
                setForm((previous) => ({ ...previous, handle }));
              }
            }}
          />
        </div>
      </div>

      {canEdit && (dirty || !pageId) && (
        <UnsavedChangesBar
          saving={save.isPending}
          onDiscard={
            pageId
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
        title={t('onlineStore.pages.deleteDialog.title', { count: 1 })}
        description={t('onlineStore.pages.deleteDialog.body')}
        confirmLabel={t('onlineStore.pages.deleteDialog.confirm', { count: 1 })}
        pending={remove.isPending}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </form>
  );
}
