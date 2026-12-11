/**
 * The translation tab (Figma 18b): a saved product's texts in the store's other language,
 * field by field beside the default language's, with how much is translated. Saves and
 * removes the translation on its own; reports unsaved changes and progress to the page.
 * @module admin
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PRODUCT_LIMITS } from '@zkzok/core/catalog/rules';
import { MEDIA_LIMITS } from '@zkzok/core/media/rules';
import { formatLanguageName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  Dialog,
  DialogContent,
  FormField,
  Input,
  Progress,
  Textarea,
  useToast,
} from '@zkzok/ui';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { buildProductQueryKey } from '../catalog-shared.tsx';
import type { ProductCatalog } from '../messages.ts';
import {
  clearProductTranslation,
  submitProductTranslation,
  type ProductRecord,
  type ProductTranslationRecord,
} from '../products-api.ts';
import { RichTextEditor } from './rich-text-editor.tsx';
import {
  calculateTranslationPercent,
  convertTranslationFormToInput,
  convertTranslationToForm,
  measureTranslationProgress,
  type TranslationForm,
} from './translation-form.ts';

/** What the page shows of the tab: unsaved changes, and the share translated. */
export interface TranslationStatus {
  readonly dirty: boolean;
  readonly percent: number;
}

/** Props of `TranslationsPanel`. */
export interface TranslationsPanelProps {
  readonly storeId: string;
  readonly product: ProductRecord;
  /** The store's default language (the product's own texts). */
  readonly sourceLocale: SupportedLocale;
  /** The language being translated to. */
  readonly targetLocale: SupportedLocale;
  readonly readOnly: boolean;
  readonly onStatusChange: (status: TranslationStatus) => void;
}

/**
 * Reads the text of saved (sanitized) HTML, to show the default description without
 * rendering markup.
 *
 * @param html - The description.
 * @returns Its text.
 */
function readHtmlText(html: string): string {
  return new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();
}

/**
 * One field: the default language's text beside its translation (stacked on phones).
 *
 * @param props - The label, the default text and its language, and the translation's control.
 * @returns The row.
 */
function TranslationRow({
  label,
  source,
  sourceLocale,
  children,
}: {
  readonly label: string;
  readonly source: string | null;
  readonly sourceLocale: SupportedLocale;
  readonly children: ReactNode;
}): React.JSX.Element {
  const { t } = useI18n<ProductCatalog>();
  return (
    <div className="grid gap-2 md:grid-cols-2 md:gap-6">
      <div className="flex flex-col gap-2">
        <span aria-hidden="true" className="hidden text-label-default md:block">
          {label}
        </span>
        <div
          lang={sourceLocale}
          dir="auto"
          className="min-h-9 rounded-md bg-muted px-3 py-2 text-body-small whitespace-pre-line"
        >
          {source?.trim() ? (
            source
          ) : (
            <span className="text-muted-foreground">
              {t('admin.productEditor.translation.empty')}
            </span>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/**
 * The translation tab.
 *
 * @param props - The product, the languages, access, and where to report changes.
 * @returns The panel.
 * @see convertTranslationFormToInput - what it saves.
 */
export function TranslationsPanel({
  storeId,
  product,
  sourceLocale,
  targetLocale,
  readOnly,
  onStatusChange,
}: TranslationsPanelProps): React.JSX.Element {
  const { t, locale } = useI18n<ProductCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const descriptionLabelId = useId();
  const record = product.translations.find((item) => item.locale === targetLocale);
  const [saved, setSaved] = useState(() => convertTranslationToForm(record));
  const [form, setForm] = useState<TranslationForm>(saved);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const dirty = JSON.stringify(saved) !== JSON.stringify(form);
  const progress = useMemo(() => measureTranslationProgress(product, form), [product, form]);
  const percent = calculateTranslationPercent(progress);

  // A newer saved translation (another save of the product) replaces an untouched form.
  const recordKey = JSON.stringify(record ?? null);
  useEffect(() => {
    if (dirty) return;
    const next = convertTranslationToForm(record);
    setSaved(next);
    setForm(next);
  }, [recordKey]);

  useEffect(() => {
    onStatusChange({ dirty, percent });
  }, [dirty, percent, onStatusChange]);

  /**
   * Puts the saved translation (or none) into the cached product and the form.
   *
   * @param next - The saved translation, or `null` once removed.
   */
  const applySavedRecord = (next: ProductTranslationRecord | null): void => {
    queryClient.setQueryData<ProductRecord>(
      buildProductQueryKey(storeId, 'product', product.id),
      (current) =>
        current && {
          ...current,
          translations: [
            ...current.translations.filter((item) => item.locale !== targetLocale),
            ...(next ? [next] : []),
          ],
        },
    );
    const form = convertTranslationToForm(next ?? undefined);
    setSaved(form);
    setForm(form);
  };

  const save = useMutation({
    mutationFn: () =>
      submitProductTranslation(
        storeId,
        product.id,
        convertTranslationFormToInput(targetLocale, form, product),
      ),
    onSuccess: (next) => {
      applySavedRecord(next);
      showToast({ variant: 'success', title: t('admin.productEditor.translation.saved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const remove = useMutation({
    mutationFn: () => clearProductTranslation(storeId, product.id, targetLocale),
    onSuccess: () => {
      applySavedRecord(null);
      setConfirmRemove(false);
      showToast({ variant: 'success', title: t('admin.productEditor.translation.removed') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('admin.products.error.save') });
    },
  });

  const updateForm = (fields: Partial<TranslationForm>): void => {
    setForm((current) => ({ ...current, ...fields }));
  };
  const sourceName = formatLanguageName(locale, sourceLocale);
  const targetName = formatLanguageName(locale, targetLocale);
  const fieldProps = { lang: targetLocale, dir: 'auto', disabled: readOnly } as const;

  return (
    <Card>
      <CardHeader
        title={targetName}
        description={t('admin.productEditor.translation.progress', { ...progress })}
      >
        <Progress
          value={percent}
          className="mt-2"
          aria-label={t('admin.productEditor.translation.progress', { ...progress })}
        />
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div
          aria-hidden="true"
          className="hidden gap-6 text-label-small text-muted-foreground md:grid md:grid-cols-2"
        >
          <span>{t('admin.productEditor.translation.source', { language: sourceName })}</span>
          <span>{targetName}</span>
        </div>
        <TranslationRow
          label={t('admin.productEditor.translation.title')}
          source={product.title}
          sourceLocale={sourceLocale}
        >
          <FormField label={t('admin.productEditor.translation.title')}>
            <Input
              {...fieldProps}
              value={form.title}
              maxLength={PRODUCT_LIMITS.titleLength}
              placeholder={product.title}
              onChange={(event) => {
                updateForm({ title: event.target.value });
              }}
            />
          </FormField>
        </TranslationRow>
        <TranslationRow
          label={t('admin.productEditor.translation.description')}
          source={readHtmlText(product.descriptionHtml)}
          sourceLocale={sourceLocale}
        >
          <div className="flex min-w-0 flex-col gap-2" lang={targetLocale}>
            <span id={descriptionLabelId} className="text-label-default">
              {t('admin.productEditor.translation.description')}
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
        </TranslationRow>
        <TranslationRow
          label={t('admin.productEditor.translation.seoTitle')}
          source={product.seoTitle}
          sourceLocale={sourceLocale}
        >
          <FormField label={t('admin.productEditor.translation.seoTitle')}>
            <Input
              {...fieldProps}
              value={form.seoTitle}
              maxLength={PRODUCT_LIMITS.seoTitleLength}
              placeholder={product.seoTitle ?? ''}
              onChange={(event) => {
                updateForm({ seoTitle: event.target.value });
              }}
            />
          </FormField>
        </TranslationRow>
        <TranslationRow
          label={t('admin.productEditor.translation.seoDescription')}
          source={product.seoDescription}
          sourceLocale={sourceLocale}
        >
          <FormField label={t('admin.productEditor.translation.seoDescription')}>
            <Textarea
              {...fieldProps}
              value={form.seoDescription}
              maxLength={PRODUCT_LIMITS.seoDescriptionLength}
              placeholder={product.seoDescription ?? ''}
              onChange={(event) => {
                updateForm({ seoDescription: event.target.value });
              }}
            />
          </FormField>
        </TranslationRow>
        {product.options.map((option) => {
          const optionLabel = t('admin.productEditor.translation.option', { name: option.name });
          return (
            <div key={option.id} className="flex flex-col gap-4">
              <TranslationRow label={optionLabel} source={option.name} sourceLocale={sourceLocale}>
                <FormField label={optionLabel}>
                  <Input
                    {...fieldProps}
                    value={form.optionNames[option.id] ?? ''}
                    placeholder={option.name}
                    onChange={(event) => {
                      updateForm({
                        optionNames: { ...form.optionNames, [option.id]: event.target.value },
                      });
                    }}
                  />
                </FormField>
              </TranslationRow>
              {option.values.map((value) => {
                const valueLabel = t('admin.productEditor.translation.value', {
                  option: option.name,
                  value,
                });
                return (
                  <TranslationRow
                    key={value}
                    label={valueLabel}
                    source={value}
                    sourceLocale={sourceLocale}
                  >
                    <FormField label={valueLabel}>
                      <Input
                        {...fieldProps}
                        value={form.optionValues[option.id]?.[value] ?? ''}
                        placeholder={value}
                        onChange={(event) => {
                          updateForm({
                            optionValues: {
                              ...form.optionValues,
                              [option.id]: {
                                ...form.optionValues[option.id],
                                [value]: event.target.value,
                              },
                            },
                          });
                        }}
                      />
                    </FormField>
                  </TranslationRow>
                );
              })}
            </div>
          );
        })}
        {product.media.map((image, index) => {
          const imageLabel = t('admin.productEditor.translation.image', { position: index + 1 });
          return (
            <TranslationRow
              key={image.id}
              label={imageLabel}
              source={image.alt}
              sourceLocale={sourceLocale}
            >
              <FormField label={imageLabel}>
                <Input
                  {...fieldProps}
                  value={form.mediaAlt[image.id] ?? ''}
                  maxLength={MEDIA_LIMITS.altLength}
                  placeholder={image.alt}
                  onChange={(event) => {
                    updateForm({ mediaAlt: { ...form.mediaAlt, [image.id]: event.target.value } });
                  }}
                />
              </FormField>
            </TranslationRow>
          );
        })}
      </CardContent>
      <CardFooter className="flex flex-wrap items-center gap-3">
        <p className="me-auto text-body-small text-muted-foreground">
          {t('admin.productEditor.translation.fallback', { language: sourceName })}
        </p>
        {!readOnly && record && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setConfirmRemove(true);
            }}
          >
            {t('admin.productEditor.translation.remove')}
          </Button>
        )}
        {!readOnly && (
          <Button
            type="button"
            disabled={!dirty || save.isPending}
            onClick={() => {
              save.mutate();
            }}
          >
            {save.isPending
              ? t('admin.productEditor.saving')
              : t('admin.productEditor.translation.save')}
          </Button>
        )}
      </CardFooter>
      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent
          title={t('admin.productEditor.translation.removeTitle', { language: targetName })}
          description={t('admin.productEditor.translation.removeBody', {
            default: sourceName,
            language: targetName,
          })}
          closeLabel={t('common.close')}
          footer={
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setConfirmRemove(false);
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
                {t('admin.productEditor.translation.remove')}
              </Button>
            </>
          }
        />
      </Dialog>
    </Card>
  );
}
