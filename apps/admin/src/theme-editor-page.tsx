/**
 * The theme editor (Figma 19, P3-06a): the default theme's sections, each section's fields
 * (texts in every store language, images, the featured collection, the button colour), and
 * the real store showing the draft in a frame beside them (ADR-0022). "Save" keeps the
 * draft and reloads the frame; "Publish" makes it the store's next version.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { formatDate, formatLanguageName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FormField,
  getIconButtonClasses,
  Icon,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Textarea,
  useToast,
  mergeClassNames,
} from '@zkzok/ui';
import { useEffect, useId, useRef, useState } from 'react';
import { buildCollectionListQuery } from './collections-api.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import type { OnlineStoreCatalog } from './messages.ts';
import {
  buildOnlineStoreQueryKey,
  createThemePreviewUrl,
  requestThemeDraft,
  requestThemeVersions,
  publishThemeDraft,
  saveThemeDraftSettings,
} from './online-store-api.ts';
import { OnlineStoreMessages, useOnlineStoreAccess } from './online-store-pages.tsx';
import { readStoreIdParam } from './products-page.tsx';
import { uploadProductImage, type ProductImage } from './products-api.ts';
import {
  addThemeValue,
  listThemeValues,
  MAX_THEME_VALUES,
  readLocalizedText,
  readSettingsValue,
  readThemeSettingsForm,
  removeThemeValue,
  THEME_EDITOR_SECTIONS,
  THEME_VALUE_ICONS,
  writeLocalizedText,
  writeSettingsValue,
  type ThemeEditorField,
  type ThemeEditorSection,
  type ThemeSettingsForm,
} from './theme-editor-form.ts';

/** The collection select's value for "the newest products" (a select needs a value). */
const NEWEST_PRODUCTS = '__newest__';

/** A colour the platform accepts (lower-case hex). */
const HEX_COLOUR = /^#[0-9a-f]{6}$/u;

/** The phone preview's width, as in Figma 230. */
const PHONE_WIDTH = 390;

/**
 * The editor's page.
 *
 * @returns The page.
 */
export function ThemeEditorPage(): React.JSX.Element {
  return (
    <OnlineStoreMessages>
      <ThemeEditor />
    </OnlineStoreMessages>
  );
}

/** What every field component needs from the editor. */
interface FieldProps {
  readonly form: ThemeSettingsForm;
  readonly locale: SupportedLocale;
  readonly readOnly: boolean;
  readonly onChange: (form: ThemeSettingsForm) => void;
}

/**
 * A choice among a few buttons, one pressed (language, preview size).
 *
 * @param props - Its name, the options and the chosen one.
 * @param props.label - Its accessible name.
 * @param props.options - Values and their labels.
 * @param props.value - The chosen value.
 * @param props.onChange - Called with the new value.
 * @returns The choice.
 */
function SegmentedChoice<V extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly value: V; readonly label: string }[];
  readonly value: V;
  readonly onChange: (value: V) => void;
}): React.JSX.Element {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-md bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => {
            onChange(option.value);
          }}
          className={mergeClassNames(
            'rounded px-3 py-1 text-label-small outline-none focus-visible:ring-2 focus-visible:ring-ring',
            option.value === value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A text field in the editing language, with its length.
 *
 * @param props - The field and the editor's state.
 * @param props.field - The field.
 * @returns The field.
 */
function LocalizedTextField({
  field,
  form,
  locale,
  readOnly,
  onChange,
}: FieldProps & {
  readonly field: Extract<ThemeEditorField, { kind: 'text' | 'textarea' }>;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const value = readLocalizedText(form, field.path, locale);
  const Control = field.kind === 'textarea' ? Textarea : Input;
  return (
    <FormField
      label={t(`onlineStore.editor.field.${field.label}` as keyof OnlineStoreCatalog)}
      helper={`${t(field.fallback ? 'onlineStore.editor.emptyHint' : 'onlineStore.editor.optionalHint')} ${t('onlineStore.editor.count', { count: value.length, max: field.max })}`}
    >
      <Control
        value={value}
        maxLength={field.max}
        disabled={readOnly}
        dir="auto"
        lang={locale}
        onChange={(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
          onChange(writeLocalizedText(form, field.path, locale, event.target.value));
        }}
      />
    </FormField>
  );
}

/**
 * An image field: the chosen image, upload or change it, remove it.
 *
 * @param props - The field, the editor's state, the store and the known images.
 * @param props.field - The field.
 * @param props.storeId - The store.
 * @param props.images - The images known by id.
 * @param props.onUploaded - Called with an uploaded image, to know it by id.
 * @returns The field.
 */
function ImageField({
  field,
  form,
  readOnly,
  onChange,
  storeId,
  images,
  onUploaded,
}: Omit<FieldProps, 'locale'> & {
  readonly field: Extract<ThemeEditorField, { kind: 'image' }>;
  readonly storeId: string;
  readonly images: ReadonlyMap<string, ProductImage>;
  readonly onUploaded: (image: ProductImage) => void;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const { showToast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const imageId = readSettingsValue(form, field.path);
  const image = typeof imageId === 'string' ? images.get(imageId) : undefined;
  const upload = useMutation({
    mutationFn: (file: File) => uploadProductImage(storeId, file, () => undefined),
    onSuccess: (uploaded) => {
      onUploaded(uploaded);
      onChange(writeSettingsValue(form, field.path, uploaded.id));
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.editor.error') });
    },
  });
  return (
    <div className="flex flex-col gap-2" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="text-label-default">
        {t('onlineStore.editor.field.image')}
      </span>
      <div className="flex items-center gap-3 rounded-lg border border-border p-2">
        <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
          {image ? (
            <img
              crossOrigin="anonymous"
              src={image.thumbnail}
              alt={image.alt}
              className="size-full object-cover"
            />
          ) : (
            <Icon name="image" size={18} />
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-body-small text-muted-foreground">
          {upload.isPending ? t('onlineStore.editor.imageUploading') : (image?.fileName ?? '')}
        </span>
        {!readOnly && (
          <>
            <input
              ref={input}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload.mutate(file);
                event.target.value = '';
              }}
            />
            <Button
              variant="outline"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {image ? t('onlineStore.editor.imageChange') : t('onlineStore.editor.imageUpload')}
            </Button>
            {image && (
              <IconButton
                icon="trash"
                variant="ghost"
                label={t('onlineStore.editor.imageRemove')}
                onClick={() => {
                  onChange(writeSettingsValue(form, field.path, undefined));
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The featured products' collection: one of the store's, or the newest products.
 *
 * @param props - The field, the editor's state and the store.
 * @param props.field - The field.
 * @param props.storeId - The store.
 * @returns The field.
 */
function CollectionField({
  field,
  form,
  readOnly,
  onChange,
  storeId,
}: Omit<FieldProps, 'locale'> & {
  readonly field: Extract<ThemeEditorField, { kind: 'collection' }>;
  readonly storeId: string;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const collections = useQuery(buildCollectionListQuery(storeId));
  const chosen = readSettingsValue(form, field.path);
  return (
    <FormField label={t('onlineStore.editor.field.collection')}>
      <Select
        value={typeof chosen === 'string' ? chosen : NEWEST_PRODUCTS}
        disabled={readOnly}
        onValueChange={(value) => {
          onChange(
            writeSettingsValue(form, field.path, value === NEWEST_PRODUCTS ? undefined : value),
          );
        }}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NEWEST_PRODUCTS}>
            {t('onlineStore.editor.field.collectionNewest')}
          </SelectItem>
          {(collections.data ?? []).map((collection) => (
            <SelectItem key={collection.id} value={collection.handle}>
              {collection.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormField>
  );
}

/**
 * The button colour: a picker and its hex value (the platform takes `#rrggbb` only).
 *
 * @param props - The field and the editor's state.
 * @param props.field - The field.
 * @returns The field.
 */
function ColorField({
  field,
  form,
  readOnly,
  onChange,
}: Omit<FieldProps, 'locale'> & {
  readonly field: Extract<ThemeEditorField, { kind: 'color' }>;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const saved = readSettingsValue(form, field.path);
  const [typed, setTyped] = useState(typeof saved === 'string' ? saved : '');
  const write = (value: string) => {
    setTyped(value);
    const colour = value.trim().toLowerCase();
    if (colour === '') onChange(writeSettingsValue(form, field.path, undefined));
    else if (HEX_COLOUR.test(colour)) onChange(writeSettingsValue(form, field.path, colour));
  };
  return (
    <FormField label={t('onlineStore.editor.field.accent')}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={t('onlineStore.editor.field.accent')}
          value={HEX_COLOUR.test(typed) ? typed : '#000000'}
          disabled={readOnly}
          className="size-9 shrink-0 cursor-pointer rounded-md border border-border bg-background"
          onChange={(event) => {
            write(event.target.value);
          }}
        />
        <Input
          value={typed}
          dir="ltr"
          maxLength={7}
          disabled={readOnly}
          placeholder="#000000"
          onChange={(event) => {
            write(event.target.value);
          }}
        />
      </div>
    </FormField>
  );
}

/**
 * The store's promises (up to four): an icon, a title and a detail each.
 *
 * @param props - The editor's state.
 * @returns The field.
 */
function ValuesField({ form, locale, readOnly, onChange }: FieldProps): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const values = listThemeValues(form);
  return (
    <div className="flex flex-col gap-4">
      {values.map((value, index) => {
        const number = index + 1;
        return (
          <fieldset
            // Promises have no id; their position is who they are.
            key={index}
            className="flex flex-col gap-3 rounded-lg border border-border p-3"
          >
            <legend className="flex w-full items-center justify-between px-1 text-label-default">
              {t('onlineStore.editor.value', { number })}
              {!readOnly && (
                <IconButton
                  icon="trash"
                  variant="ghost"
                  label={t('onlineStore.editor.removeValue', { number })}
                  onClick={() => {
                    onChange(removeThemeValue(form, index));
                  }}
                />
              )}
            </legend>
            <FormField label={t('onlineStore.editor.field.icon')}>
              <Select
                value={typeof value['icon'] === 'string' ? value['icon'] : THEME_VALUE_ICONS[0]}
                disabled={readOnly}
                onValueChange={(icon) => {
                  onChange(writeSettingsValue(form, ['values', index, 'icon'], icon));
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {THEME_VALUE_ICONS.map((icon) => (
                    <SelectItem key={icon} value={icon}>
                      {t(`onlineStore.editor.icon.${icon}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
            <LocalizedTextField
              field={{ kind: 'text', path: ['values', index, 'title'], label: 'title', max: 40 }}
              form={form}
              locale={locale}
              readOnly={readOnly}
              onChange={onChange}
            />
            <LocalizedTextField
              field={{ kind: 'text', path: ['values', index, 'text'], label: 'valueText', max: 80 }}
              form={form}
              locale={locale}
              readOnly={readOnly}
              onChange={onChange}
            />
          </fieldset>
        );
      })}
      {!readOnly && values.length < MAX_THEME_VALUES && (
        <Button
          variant="outline"
          icon="plus"
          onClick={() => {
            onChange(addThemeValue(form));
          }}
        >
          {t('onlineStore.editor.addValue')}
        </Button>
      )}
    </div>
  );
}

/**
 * The editor's content: its bar, the sections, the frame and the chosen section's fields.
 *
 * @returns The editor.
 */
function ThemeEditor(): React.JSX.Element {
  const { t, locale: adminLocale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const readOnly = !canEdit;
  const draftKey = buildOnlineStoreQueryKey(storeId, 'theme-draft');
  const versionsKey = buildOnlineStoreQueryKey(storeId, 'theme-versions');
  const draft = useQuery({ queryKey: draftKey, queryFn: () => requestThemeDraft(storeId) });
  const versions = useQuery({
    queryKey: versionsKey,
    queryFn: () => requestThemeVersions(storeId),
  });

  const [form, setForm] = useState<ThemeSettingsForm | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [sectionId, setSectionId] = useState<ThemeEditorSection['id']>('hero');
  const [editLocale, setEditLocale] = useState<SupportedLocale | null>(null);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // Two previews made in the same second share a token, so the frame reloads by this count.
  const [previewRevision, setPreviewRevision] = useState(0);
  const [uploaded, setUploaded] = useState<readonly ProductImage[]>([]);

  // The form starts from the draft once, so a refetch never drops what is being typed.
  useEffect(() => {
    if (draft.data && form === null) {
      const start = readThemeSettingsForm(draft.data.settings);
      setForm(start);
      setSaved(JSON.stringify(start));
    }
  }, [draft.data, form]);

  const languages = store?.languages ?? [];
  const locale = editLocale ?? store?.defaultLanguage ?? adminLocale;
  const storefrontUrl = store?.storefrontUrl;
  // The frame shows the store in the language being edited (its own has no prefix).
  const previewPath = !store || locale === store.defaultLanguage ? '/' : `/${locale}/`;
  /** Opens a fresh preview of the saved draft in the frame. */
  const refreshPreview = async () => {
    if (storefrontUrl) {
      setPreviewUrl(await createThemePreviewUrl(storeId, storefrontUrl, previewPath));
      setPreviewRevision((revision) => revision + 1);
    }
  };
  useEffect(() => {
    if (storefrontUrl) {
      void createThemePreviewUrl(storeId, storefrontUrl, previewPath).then(
        setPreviewUrl,
        () => undefined,
      );
    }
  }, [storeId, storefrontUrl, previewPath]);
  const images = new Map(
    [...(draft.data?.images ?? []), ...uploaded].map((image) => [image.id, image]),
  );
  const dirty = form !== null && JSON.stringify(form) !== saved;

  const save = useMutation({
    mutationFn: (settings: ThemeSettingsForm) => saveThemeDraftSettings(storeId, settings),
    onSuccess: async (record) => {
      const next = readThemeSettingsForm(record.settings);
      setForm(next);
      setSaved(JSON.stringify(next));
      queryClient.setQueryData(draftKey, record);
      showToast({ variant: 'success', title: t('onlineStore.editor.saved') });
      await refreshPreview();
    },
    onError: (error) => {
      showToast({
        variant: 'error',
        title: t('onlineStore.editor.error'),
        ...(error instanceof GraphqlRequestError && error.field
          ? { description: error.field }
          : {}),
      });
    },
  });
  const publish = useMutation({
    mutationFn: async (settings: ThemeSettingsForm) => {
      if (dirty) await saveThemeDraftSettings(storeId, settings);
      return publishThemeDraft(storeId);
    },
    onSuccess: async (record) => {
      const next = readThemeSettingsForm(record.settings);
      setForm(next);
      setSaved(JSON.stringify(next));
      queryClient.setQueryData(draftKey, record);
      showToast({
        variant: 'success',
        title: t('onlineStore.editor.published', { version: record.publishedVersion ?? 0 }),
      });
      await queryClient.invalidateQueries({ queryKey: versionsKey });
      await refreshPreview();
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.editor.error') });
    },
  });

  const section =
    THEME_EDITOR_SECTIONS.find((candidate) => candidate.id === sectionId) ??
    THEME_EDITOR_SECTIONS[0];
  const groups = ['header', 'template', 'footer', 'theme'] as const;
  const busy = save.isPending || publish.isPending;
  const fieldProps = form ? { form, locale, readOnly, onChange: setForm } : null;

  return (
    <div className="flex min-h-dvh flex-col bg-muted/40">
      <header className="flex flex-wrap items-center gap-3 border-b border-border bg-background px-4 py-2">
        <Link
          to="/s/$storeId/online-store"
          params={{ storeId }}
          aria-label={t('onlineStore.editor.back')}
          className={getIconButtonClasses({ variant: 'ghost' })}
        >
          <Icon name="left" size={18} className="icon--directional" />
        </Link>
        <div className="flex min-w-0 flex-col">
          <h1 className="truncate text-label-default">
            {t('onlineStore.editor.title', {
              theme: t('onlineStore.themes.defaultName'),
              store: store?.name ?? '',
            })}
          </h1>
          <span className="text-body-small text-muted-foreground">
            {dirty ? t('onlineStore.editor.unsaved') : t('onlineStore.themes.live')}
          </span>
        </div>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {languages.length > 1 && (
            <SegmentedChoice
              label={t('onlineStore.editor.language')}
              options={languages.map((language) => ({
                value: language,
                label: formatLanguageName(adminLocale, language),
              }))}
              value={locale}
              onChange={setEditLocale}
            />
          )}
          <SegmentedChoice
            label={t('onlineStore.editor.device')}
            options={[
              { value: 'desktop', label: t('onlineStore.editor.desktop') },
              { value: 'mobile', label: t('onlineStore.editor.mobile') },
            ]}
            value={device}
            onChange={setDevice}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton icon="clock" variant="ghost" label={t('onlineStore.editor.history')} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled>
                {t('onlineStore.editor.historyDraft')}
                {dirty && ` · ${t('onlineStore.editor.unsaved')}`}
              </DropdownMenuItem>
              {(versions.data ?? []).length === 0 ? (
                <DropdownMenuItem disabled>{t('onlineStore.editor.historyEmpty')}</DropdownMenuItem>
              ) : (
                (versions.data ?? []).map((entry) => (
                  <DropdownMenuItem key={entry.version} disabled>
                    <span className="flex flex-col">
                      <span>
                        {t('onlineStore.editor.historyVersion', { version: entry.version })}
                      </span>
                      <span className="text-body-small text-muted-foreground">
                        {t('onlineStore.editor.historyBy', {
                          date: formatDate(adminLocale, new Date(entry.publishedAt), {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }),
                          name: entry.publishedBy ?? '—',
                        })}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {previewUrl && (
            <Button variant="outline" icon="eye" asChild>
              <a href={previewUrl} target="_blank" rel="noopener">
                {t('onlineStore.editor.preview')}
              </a>
            </Button>
          )}
          {!readOnly && (
            <>
              <Button
                variant="outline"
                disabled={!dirty || busy}
                onClick={() => {
                  if (form) save.mutate(form);
                }}
              >
                {save.isPending ? t('onlineStore.editor.saving') : t('onlineStore.editor.save')}
              </Button>
              <Button
                disabled={busy || form === null}
                onClick={() => {
                  if (form) publish.mutate(form);
                }}
              >
                {publish.isPending
                  ? t('onlineStore.editor.publishing')
                  : t('onlineStore.editor.publish')}
              </Button>
            </>
          )}
        </div>
      </header>

      <div className="grid flex-1 gap-0 lg:grid-cols-[16rem_minmax(0,1fr)_20rem]">
        <nav
          aria-label={t('onlineStore.editor.sections')}
          className="flex flex-col gap-4 border-b border-border bg-background p-3 lg:border-e lg:border-b-0"
        >
          {groups.map((group) => (
            <div key={group} className="flex flex-col gap-1">
              <h2 className="px-2 text-label-small text-muted-foreground">
                {t(`onlineStore.editor.group.${group}`)}
              </h2>
              <ul className="flex flex-col gap-0.5">
                {THEME_EDITOR_SECTIONS.filter((candidate) => candidate.group === group).map(
                  (candidate) => (
                    <li key={candidate.id}>
                      <button
                        type="button"
                        aria-current={candidate.id === section?.id ? 'true' : undefined}
                        onClick={() => {
                          setSectionId(candidate.id);
                        }}
                        className={mergeClassNames(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-body-default outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          candidate.id === section?.id ? 'bg-accent' : 'hover:bg-accent',
                        )}
                      >
                        <Icon name={candidate.icon} size={16} />
                        {t(`onlineStore.editor.section.${candidate.id}`)}
                      </button>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </nav>

        <div className="order-last flex justify-center p-4 lg:order-none">
          {previewUrl ? (
            <iframe
              key={`${previewUrl}#${String(previewRevision)}`}
              title={t('onlineStore.editor.previewFrame')}
              src={previewUrl}
              sandbox="allow-scripts allow-same-origin allow-forms"
              className="h-[75dvh] w-full rounded-lg border border-border bg-background shadow-sm transition-[max-width] lg:h-full"
              style={{ maxWidth: device === 'mobile' ? PHONE_WIDTH : undefined }}
            />
          ) : (
            <Skeleton className="h-[75dvh] w-full rounded-lg" />
          )}
        </div>

        <aside
          aria-label={section ? t(`onlineStore.editor.section.${section.id}`) : undefined}
          className="flex flex-col gap-4 border-b border-border bg-background p-4 lg:border-s lg:border-b-0"
        >
          {section && (
            <h2 className="text-heading-h5">{t(`onlineStore.editor.section.${section.id}`)}</h2>
          )}
          {readOnly && <Alert variant="info" title={t('onlineStore.editor.readOnly')} />}
          {fieldProps && section ? (
            section.fields.map((field) => {
              const key = 'path' in field ? field.path.join('.') : field.kind;
              switch (field.kind) {
                case 'text':
                case 'textarea':
                  return <LocalizedTextField key={key} field={field} {...fieldProps} />;
                case 'image':
                  return (
                    <ImageField
                      key={key}
                      field={field}
                      {...fieldProps}
                      storeId={storeId}
                      images={images}
                      onUploaded={(image) => {
                        setUploaded((list) => [...list, image]);
                      }}
                    />
                  );
                case 'collection':
                  return (
                    <CollectionField key={key} field={field} {...fieldProps} storeId={storeId} />
                  );
                case 'color':
                  return <ColorField key={key} field={field} {...fieldProps} />;
                case 'values':
                  return <ValuesField key={key} {...fieldProps} />;
              }
            })
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </aside>
      </div>
    </div>
  );
}
