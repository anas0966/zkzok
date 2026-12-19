/**
 * The preferences screen (Figma 98, P3-06d): the home page's title and description in each
 * store language with their counts, the share image, and the password protection (on or off,
 * a new password, and the visitors' message by language), saved from the unsaved changes bar.
 * The password is never read back: the screen only knows whether one is set.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { formatLanguageName, type SupportedLocale } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  FormField,
  Icon,
  Input,
  Switch,
  Textarea,
  useToast,
} from '@zkzok/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readFieldSaveError } from './catalog-shared.tsx';
import type { OnlineStoreCatalog } from './messages.ts';
import {
  OnlineStoreHeader,
  OnlineStoreMessages,
  useOnlineStoreAccess,
} from './online-store-pages.tsx';
import {
  convertPreferencesFormToInput,
  convertPreferencesToForm,
  findPreferencesProblem,
  PREFERENCE_LIMITS,
  writePreferenceText,
  type PreferencesForm,
  type PreferenceTextField,
} from './preferences-form.ts';
import {
  EditorLoadState,
  LeaveGuardDialog,
  UnsavedChangesBar,
  useLeaveGuard,
} from './product-editor/editor-chrome.tsx';
import { ProductMessages } from './product-messages.tsx';
import { uploadProductImage } from './products-api.ts';
import { readStoreIdParam } from './products-page.tsx';
import {
  buildPreferencesQueryKey,
  requestStorePreferences,
  writeStorePreferences,
} from './redirects-api.ts';
import { SegmentedChoice } from './segmented-choice.tsx';
import { TrackersCard } from './trackers-card.tsx';

/**
 * Screen 98 with the online store's messages and the editors' (the unsaved changes bar).
 *
 * @returns The page.
 */
export function PreferencesPage(): React.JSX.Element {
  return (
    <ProductMessages>
      <OnlineStoreMessages>
        <PreferencesEditor />
      </OnlineStoreMessages>
    </ProductMessages>
  );
}

/** Props of `CountedTextField`. */
interface CountedTextFieldProps {
  readonly label: string;
  readonly helper?: string;
  readonly value: string;
  readonly max: number;
  readonly locale: string;
  readonly multiline?: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}

/**
 * A text in one language with its count of characters ("42 of 70 characters").
 *
 * @param props - The label, the text, its limit and language.
 * @returns The field.
 */
function CountedTextField({
  label,
  helper,
  value,
  max,
  locale,
  multiline = false,
  disabled,
  onChange,
}: CountedTextFieldProps): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const control = {
    value,
    maxLength: max,
    disabled,
    dir: 'auto',
    lang: locale,
  } as const;
  return (
    <FormField
      label={label}
      helper={`${helper ? `${helper} ` : ''}${t('onlineStore.preferences.count', { count: value.length, max })}`}
    >
      {multiline ? (
        <Textarea
          {...control}
          rows={3}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <Input
          {...control}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
    </FormField>
  );
}

/**
 * The share image: its thumbnail, and upload, replace and remove.
 *
 * @param props - The store, the image and the form's setter.
 * @param props.storeId - The store.
 * @param props.image - The image, or null.
 * @param props.readOnly - Whether the person may only look.
 * @param props.onChange - Sets the image (null removes it).
 * @returns The card.
 */
function ShareImageCard({
  storeId,
  image,
  readOnly,
  onChange,
}: {
  readonly storeId: string;
  readonly image: PreferencesForm['shareImage'];
  readonly readOnly: boolean;
  readonly onChange: (image: PreferencesForm['shareImage']) => void;
}): React.JSX.Element {
  const { t } = useI18n<OnlineStoreCatalog>();
  const { showToast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const upload = useMutation({
    mutationFn: (file: File) => uploadProductImage(storeId, file, () => undefined),
    onSuccess: (uploaded) => {
      onChange({ id: uploaded.id, url: uploaded.thumbnail });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('onlineStore.preferences.share.error') });
    },
  });
  return (
    <Card>
      <CardHeader
        title={t('onlineStore.preferences.share.title')}
        description={t('onlineStore.preferences.share.help')}
      />
      <CardContent className="flex flex-col gap-3">
        <div className="flex aspect-[1200/628] w-full max-w-md items-center justify-center overflow-hidden rounded-lg border border-border bg-muted text-muted-foreground">
          {image ? (
            <img
              crossOrigin="anonymous"
              src={image.url}
              alt={t('onlineStore.preferences.share.alt')}
              className="size-full object-cover"
            />
          ) : (
            <Icon name="image" size={24} />
          )}
        </div>
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={input}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              aria-label={t('onlineStore.preferences.share.upload')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload.mutate(file);
                event.target.value = '';
              }}
            />
            <Button
              variant="outline"
              icon="upload"
              disabled={upload.isPending}
              onClick={() => input.current?.click()}
            >
              {upload.isPending
                ? t('onlineStore.preferences.share.uploading')
                : t(
                    image
                      ? 'onlineStore.preferences.share.replace'
                      : 'onlineStore.preferences.share.upload',
                  )}
            </Button>
            {image && (
              <Button
                variant="ghost"
                icon="trash"
                onClick={() => {
                  onChange(null);
                }}
              >
                {t('onlineStore.preferences.share.remove')}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The preferences editor.
 *
 * @returns The screen.
 */
function PreferencesEditor(): React.JSX.Element {
  const { t, locale: adminLocale } = useI18n<OnlineStoreCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { store, canEdit } = useOnlineStoreAccess(storeId);
  const record = useQuery({
    queryKey: buildPreferencesQueryKey(storeId),
    queryFn: () => requestStorePreferences(storeId),
  });
  const [saved, setSaved] = useState<PreferencesForm | null>(null);
  const [form, setForm] = useState<PreferencesForm | null>(null);
  const [passwordError, setPasswordError] = useState(false);
  const [editLocale, setEditLocale] = useState<SupportedLocale | null>(null);

  // Load the saved preferences once, and again after another save of them.
  useEffect(() => {
    if (!record.data) return;
    const next = convertPreferencesToForm(record.data);
    setSaved(next);
    setForm(next);
    setPasswordError(false);
  }, [record.data]);

  const dirty = useMemo(
    () => saved !== null && JSON.stringify(saved) !== JSON.stringify(form),
    [saved, form],
  );
  const save = useMutation({
    mutationFn: (input: Parameters<typeof writeStorePreferences>[1]) =>
      writeStorePreferences(storeId, input),
    onSuccess: (result) => {
      queryClient.setQueryData(buildPreferencesQueryKey(storeId), result);
      showToast({ variant: 'success', title: t('onlineStore.preferences.saved') });
    },
    onError: (error) => {
      const refusal = readFieldSaveError(error);
      if (refusal?.['password']) setPasswordError(true);
      showToast({
        variant: 'error',
        title: t(
          refusal
            ? 'onlineStore.preferences.error.fixFields'
            : 'onlineStore.preferences.error.save',
        ),
      });
    },
  });
  const blocker = useLeaveGuard(dirty, save.isPending);

  if (!saved || !form || !store || record.error) {
    return (
      <EditorLoadState
        missing={false}
        failed={store === null || Boolean(record.error)}
        errorTitle={t('onlineStore.preferences.error.load')}
      />
    );
  }

  const readOnly = !canEdit;
  const passwordSet = record.data?.passwordSet ?? false;
  const defaultLanguage = store.defaultLanguage ?? adminLocale;
  const languages = store.languages.length > 0 ? store.languages : [defaultLanguage];
  const locale = editLocale ?? defaultLanguage;
  const readText = (field: PreferenceTextField) => form[field][locale] ?? '';
  const writeText = (field: PreferenceTextField, value: string) => {
    setForm(writePreferenceText(form, field, locale, value));
  };
  const submit = () => {
    if (findPreferencesProblem(form, passwordSet)) {
      setPasswordError(true);
      showToast({ variant: 'error', title: t('onlineStore.preferences.error.fixFields') });
      return;
    }
    save.mutate(convertPreferencesFormToInput(saved, form));
  };

  return (
    <form
      className="flex flex-col gap-5 pb-24"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <OnlineStoreHeader storeId={storeId} store={store} />
      <p className="text-body-default text-muted-foreground">
        {t('onlineStore.preferences.description')}
      </p>
      {readOnly && <Alert variant="info" title={t('onlineStore.preferences.readOnly')} />}
      {languages.length > 1 && (
        <div className="self-start">
          <SegmentedChoice
            label={t('onlineStore.preferences.language')}
            options={languages.map((language) => ({
              value: language,
              label: formatLanguageName(adminLocale, language),
            }))}
            value={locale}
            onChange={setEditLocale}
          />
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={t('onlineStore.preferences.home.title')}
            description={t('onlineStore.preferences.home.help')}
          />
          <CardContent className="flex flex-col gap-4">
            <CountedTextField
              label={t('onlineStore.preferences.home.titleLabel')}
              value={readText('homeTitle')}
              max={PREFERENCE_LIMITS.homeTitle}
              locale={locale}
              disabled={readOnly}
              onChange={(value) => {
                writeText('homeTitle', value);
              }}
            />
            <CountedTextField
              label={t('onlineStore.preferences.home.descriptionLabel')}
              value={readText('homeDescription')}
              max={PREFERENCE_LIMITS.homeDescription}
              locale={locale}
              multiline
              disabled={readOnly}
              onChange={(value) => {
                writeText('homeDescription', value);
              }}
            />
          </CardContent>
        </Card>
        <ShareImageCard
          storeId={storeId}
          image={form.shareImage}
          readOnly={readOnly}
          onChange={(shareImage) => {
            setForm({ ...form, shareImage });
          }}
        />
      </div>

      <Card>
        <CardHeader
          title={t('onlineStore.preferences.password.title')}
          description={t('onlineStore.preferences.password.help')}
        >
          {saved.passwordEnabled && (
            <Badge variant="warning" icon="lock" className="self-start">
              {t('onlineStore.preferences.password.on')}
            </Badge>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Switch
            label={t('onlineStore.preferences.password.enabled')}
            checked={form.passwordEnabled}
            disabled={readOnly}
            onCheckedChange={(passwordEnabled) => {
              setForm({ ...form, passwordEnabled });
              setPasswordError(false);
            }}
          />
          {(form.passwordEnabled || passwordSet) && (
            <>
              <FormField
                label={t('onlineStore.preferences.password.label')}
                helper={t(
                  passwordSet
                    ? 'onlineStore.preferences.password.helpSet'
                    : 'onlineStore.preferences.password.helpNew',
                )}
                error={passwordError ? t('onlineStore.preferences.password.error') : undefined}
              >
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  maxLength={PREFERENCE_LIMITS.passwordMax}
                  disabled={readOnly}
                  onChange={(event) => {
                    setForm({ ...form, password: event.target.value });
                    setPasswordError(false);
                  }}
                />
              </FormField>
              <CountedTextField
                label={t('onlineStore.preferences.password.message')}
                helper={t('onlineStore.preferences.password.messageHelp')}
                value={readText('passwordMessage')}
                max={PREFERENCE_LIMITS.passwordMessage}
                locale={locale}
                multiline
                disabled={readOnly}
                onChange={(value) => {
                  writeText('passwordMessage', value);
                }}
              />
            </>
          )}
        </CardContent>
      </Card>

      <TrackersCard
        trackers={form.trackers}
        readOnly={readOnly}
        onChange={(trackers) => {
          setForm({ ...form, trackers });
        }}
      />

      {canEdit && dirty && (
        <UnsavedChangesBar
          saving={save.isPending}
          onDiscard={() => {
            setForm(saved);
            setPasswordError(false);
          }}
        />
      )}
      <LeaveGuardDialog blocker={blocker} />
    </form>
  );
}
