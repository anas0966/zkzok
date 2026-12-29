/**
 * The notifications screen (Figma 47, P4-09b): the store's customer messages with a switch
 * per channel (saved at once) and "Edit" for their email texts with a live preview; the cash
 * on delivery and sign-in codes, always on; the sending address; and the member's own team
 * alerts. Those who may only view see it all without changing the store's messages; every
 * member chooses their own alerts. Owner's decision: AI writing, webhooks and branding later.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { MESSAGE_VARIABLES } from '@zkzok/core/notifications/messages';
import { hasAccess } from '@zkzok/core/permissions/catalog';
import { I18nScope, useI18n } from '@zkzok/i18n/react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Dialog,
  DialogContent,
  FormField,
  Icon,
  Input,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import { buildAppConnectionsQueryKey, requestAppConnections } from './apps-api.ts';
import { buildProductQueryKey } from './catalog-shared.tsx';
import { buildDomainsQueryKey, requestStoreDomains } from './domains-api.ts';
import { loadNotificationsCatalog, type NotificationsCatalog } from './messages.ts';
import {
  buildNotificationsQueryKey,
  requestStoreAlertPreferences,
  requestStoreMessagePreview,
  requestStoreMessageSettings,
  submitStoreAlertPreference,
  submitStoreMessageSetting,
  type CustomerMessageName,
  type MemberAlertRecord,
  type StoreMessageSettingRecord,
} from './notifications-api.ts';
import { EditorLoadState } from './product-editor/editor-chrome.tsx';
import { fetchProductStore } from './products-api.ts';
import { readStoreIdParam, useDebouncedValue } from './store-route.ts';
import { SegmentedChoice } from './segmented-choice.tsx';
import { StoreSettingsLayout } from './store-settings-nav.tsx';
import {
  buildWhatsappAppQueryKey,
  readWhatsappMessageStatus,
  requestWhatsappApp,
  WHATSAPP_APP_ID,
  WHATSAPP_TEMPLATE_BADGES,
  type WhatsappTemplateStatusValue,
} from './whatsapp-api.ts';

/** The messages the platform always sends: the purchase and sign-in need them. */
const ALWAYS_ON_MESSAGES = ['codConfirmation', 'customerSignIn'] as const;

/** A message's texts in one language, as the dialog edits them. */
interface MessageTextsForm {
  readonly subject: string;
  readonly heading: string;
  readonly body: string;
}

/** The parts of a message's texts, in the dialog's order. */
const TEXT_PARTS = ['subject', 'heading', 'body'] as const;

/** How long typing rests before the preview follows it. */
const PREVIEW_DELAY_MS = 400;

/**
 * Screen 47 with its messages.
 *
 * @returns The page.
 */
export function NotificationsPage(): React.JSX.Element {
  return (
    <I18nScope loadCatalog={loadNotificationsCatalog}>
      <NotificationsScreen />
    </I18nScope>
  );
}

/**
 * The notifications page.
 *
 * @returns The page.
 */
function NotificationsScreen(): React.JSX.Element {
  const { t } = useI18n<NotificationsCatalog>();
  const storeId = readStoreIdParam(useParams({ strict: false }) as unknown);
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState<StoreMessageSettingRecord | null>(null);
  const store = useQuery({
    queryKey: buildProductQueryKey(storeId, 'store'),
    queryFn: () => fetchProductStore(storeId),
  });
  const messagesKey = buildNotificationsQueryKey(storeId, 'messages');
  const messages = useQuery({
    queryKey: messagesKey,
    queryFn: () => requestStoreMessageSettings(storeId),
  });
  const domains = useQuery({
    queryKey: buildDomainsQueryKey(storeId),
    queryFn: () => requestStoreDomains(storeId),
  });
  // The store's own WhatsApp number (P5-10): its messages go from it once their template is
  // approved, so each shows its template's review.
  const messaging = useQuery({
    queryKey: buildAppConnectionsQueryKey(storeId, 'messaging'),
    queryFn: () => requestAppConnections(storeId, 'messaging'),
  });
  const storeNumber =
    messaging.data?.find((row) => row.appId === WHATSAPP_APP_ID && row.status === 'connected')
      ?.publicKey ?? null;
  const whatsapp = useQuery({
    queryKey: buildWhatsappAppQueryKey(storeId),
    queryFn: () => requestWhatsappApp(storeId),
    enabled: storeNumber !== null,
  });
  const save = useMutation({
    mutationFn: (change: {
      readonly message: CustomerMessageName;
      readonly emailEnabled: boolean;
      readonly whatsappEnabled: boolean;
      readonly texts?: { readonly ar: MessageTextsForm; readonly en: MessageTextsForm };
    }) =>
      submitStoreMessageSetting(storeId, change.message, {
        emailEnabled: change.emailEnabled,
        whatsappEnabled: change.whatsappEnabled,
        ...(change.texts ? { ar: change.texts.ar, en: change.texts.en } : {}),
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData<StoreMessageSettingRecord[]>(messagesKey, (current) =>
        current?.map((row) => (row.message === saved.message ? saved : row)),
      );
      showToast({ variant: 'success', title: t('notifications.toast.saved') });
      setEditing(null);
    },
    onError: () => {
      showToast({ variant: 'error', title: t('notifications.error.save') });
    },
  });
  const canEdit = hasAccess(
    store.data?.permissions.find((row) => row.area === 'settings'),
    'edit',
  );
  if (!messages.data || !store.data) {
    return (
      <StoreSettingsLayout storeId={storeId}>
        <EditorLoadState
          missing={false}
          failed={Boolean(messages.error) || store.data === null}
          errorTitle={t('notifications.error.load')}
        />
      </StoreSettingsLayout>
    );
  }
  const sender = domains.data?.sender;
  const senderAddress = sender?.status === 'verified' ? sender.address : null;
  return (
    <StoreSettingsLayout storeId={storeId}>
      <div className="flex flex-col gap-5 pb-12">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-heading-h3">{t('notifications.title')}</h1>
            <p className="text-body-default text-muted-foreground">
              {t('notifications.description', { store: store.data.name })}
            </p>
          </div>
          <Button asChild variant="outline">
            <Link to="/s/$storeId/settings/domains" params={{ storeId }}>
              <Icon name="mail" size={16} />
              {t('notifications.senderSettings')}
            </Link>
          </Button>
        </header>
        <Card>
          <CardHeader
            title={t('notifications.customer.title')}
            description={
              senderAddress
                ? t('notifications.customer.sentFrom', { address: senderAddress })
                : t('notifications.customer.sentFromPlatform', { store: store.data.name })
            }
          />
          <CardContent className="flex flex-col gap-3">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-small text-muted-foreground">
              <span>
                {storeNumber
                  ? t('notifications.customer.whatsappFrom', { number: storeNumber })
                  : t('notifications.customer.whatsappFromPlatform')}
              </span>
              <Link
                to="/s/$storeId/apps/$appId"
                params={{ storeId, appId: WHATSAPP_APP_ID }}
                className="text-label-default text-foreground underline-offset-4 hover:underline"
              >
                {t('notifications.whatsappSettings')}
              </Link>
            </p>
            <MessagesTable
              rows={messages.data}
              readWhatsappStatus={
                storeNumber && whatsapp.data
                  ? (message) => readWhatsappMessageStatus(whatsapp.data.whatsappTemplates, message)
                  : null
              }
              canEdit={canEdit}
              pending={save.isPending}
              onToggle={(row, channel, enabled) => {
                save.mutate({
                  message: row.message,
                  emailEnabled: channel === 'email' ? enabled : row.emailEnabled,
                  whatsappEnabled: channel === 'whatsapp' ? enabled : row.whatsappEnabled,
                });
              }}
              onEdit={setEditing}
            />
          </CardContent>
        </Card>
        <StaffAlertsCard storeId={storeId} />
      </div>
      {editing && (
        <MessageTextsDialog
          storeId={storeId}
          setting={editing}
          pending={save.isPending}
          onClose={() => {
            setEditing(null);
          }}
          onSave={(texts) => {
            save.mutate({
              message: editing.message,
              emailEnabled: editing.emailEnabled,
              whatsappEnabled: editing.whatsappEnabled,
              texts,
            });
          }}
        />
      )}
    </StoreSettingsLayout>
  );
}

/**
 * The customer messages' table: each with its channels' switches and "Edit", then the two
 * the platform always sends.
 *
 * @param props - The messages, the right to change them, and the actions.
 * @param props.rows - The messages.
 * @param props.readWhatsappStatus - A message's template review in the store's own WhatsApp
 *   account, or `null` while the platform's number sends.
 * @param props.canEdit - Whether the member may change them.
 * @param props.pending - Whether a change is being saved.
 * @param props.onToggle - Turns a channel on or off.
 * @param props.onEdit - Opens a message's texts.
 * @returns The table.
 */
function MessagesTable({
  rows,
  readWhatsappStatus,
  canEdit,
  pending,
  onToggle,
  onEdit,
}: {
  readonly rows: readonly StoreMessageSettingRecord[];
  readonly readWhatsappStatus:
    ((message: CustomerMessageName) => WhatsappTemplateStatusValue | null) | null;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly onToggle: (
    row: StoreMessageSettingRecord,
    channel: 'email' | 'whatsapp',
    enabled: boolean,
  ) => void;
  readonly onEdit: (row: StoreMessageSettingRecord) => void;
}): React.JSX.Element {
  const { t } = useI18n<NotificationsCatalog>();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('notifications.column.template')}</TableHead>
          <TableHead>{t('notifications.column.email')}</TableHead>
          <TableHead>{t('notifications.column.whatsapp')}</TableHead>
          <TableHead>
            <span className="sr-only">{t('notifications.column.actions')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const name = t(`notifications.message.${row.message}`);
          return (
            <TableRow key={row.message}>
              <TableCell>
                <MessageName message={row.message} />
              </TableCell>
              {(['email', 'whatsapp'] as const).map((channel) => {
                const review = channel === 'whatsapp' ? readWhatsappStatus?.(row.message) : null;
                return (
                  <TableCell key={channel}>
                    <span className="flex flex-wrap items-center gap-2">
                      <Switch
                        aria-label={t('notifications.channelLabel', {
                          channel: t(`notifications.column.${channel}`),
                          message: name,
                        })}
                        checked={channel === 'email' ? row.emailEnabled : row.whatsappEnabled}
                        disabled={!canEdit || pending}
                        onCheckedChange={(enabled) => {
                          onToggle(row, channel, enabled);
                        }}
                      />
                      {review && (
                        <Badge
                          variant={WHATSAPP_TEMPLATE_BADGES[review]}
                          aria-label={t('notifications.whatsappTemplate.label', {
                            message: name,
                            status: t(`notifications.whatsappTemplate.${review}`),
                          })}
                        >
                          {t(`notifications.whatsappTemplate.${review}`)}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                );
              })}
              <TableCell className="text-end">
                {canEdit && (
                  <Button
                    variant="ghost"
                    aria-label={`${t('notifications.edit')} ${name}`}
                    onClick={() => {
                      onEdit(row);
                    }}
                  >
                    {t('notifications.edit')}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          );
        })}
        {ALWAYS_ON_MESSAGES.map((message) => (
          <TableRow key={message}>
            <TableCell>
              <MessageName message={message} />
            </TableCell>
            <TableCell colSpan={3}>
              <Badge variant="secondary">{t('notifications.alwaysOn')}</Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * A message's name and when it is sent.
 *
 * @param props - The message.
 * @param props.message - Its key.
 * @returns The two lines.
 */
function MessageName({
  message,
}: {
  readonly message: CustomerMessageName | (typeof ALWAYS_ON_MESSAGES)[number];
}): React.JSX.Element {
  const { t } = useI18n<NotificationsCatalog>();
  return (
    <div className="flex flex-col">
      <span className="text-label-default">{t(`notifications.message.${message}`)}</span>
      <span className="text-body-small text-muted-foreground">
        {t(`notifications.message.${message}.when`)}
      </span>
    </div>
  );
}

/**
 * The member's own team alerts: on or off, each saved at once; one their role does not reach
 * shows why.
 *
 * @param props - The store.
 * @param props.storeId - The store.
 * @returns The card.
 */
function StaffAlertsCard({ storeId }: { readonly storeId: string }): React.JSX.Element {
  const { t } = useI18n<NotificationsCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const key = buildNotificationsQueryKey(storeId, 'alerts');
  const alerts = useQuery({ queryKey: key, queryFn: () => requestStoreAlertPreferences(storeId) });
  const save = useMutation({
    mutationFn: (change: {
      readonly alert: MemberAlertRecord['alert'];
      readonly enabled: boolean;
    }) => submitStoreAlertPreference(storeId, change.alert, change.enabled),
    onSuccess: (saved) => {
      queryClient.setQueryData(key, saved);
      showToast({ variant: 'success', title: t('notifications.toast.alertSaved') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('notifications.error.save') });
    },
  });
  return (
    <Card>
      <CardHeader
        title={t('notifications.staff.title')}
        description={t('notifications.staff.description')}
      />
      <CardContent className="flex flex-col divide-y divide-border">
        {(alerts.data ?? []).map((row) => (
          <div key={row.alert} className="flex items-center justify-between gap-4 py-3">
            <div className="flex flex-col">
              <span className="text-label-default">{t(`notifications.alert.${row.alert}`)}</span>
              <span className="text-body-small text-muted-foreground">
                {row.available
                  ? t(`notifications.alert.${row.alert}.when`)
                  : t('notifications.staff.unavailable')}
              </span>
            </div>
            <Switch
              aria-label={`${t(`notifications.alert.${row.alert}`)} · ${t('notifications.staff.byEmail')}`}
              checked={row.available && row.enabled}
              disabled={!row.available || save.isPending}
              onCheckedChange={(enabled) => {
                save.mutate({ alert: row.alert, enabled });
              }}
            />
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Reads a message's saved texts in a language as the dialog's form.
 *
 * @param texts - The saved texts.
 * @returns The form, empty parts as `''`.
 */
function readTextsForm(texts: StoreMessageSettingRecord['ar']): MessageTextsForm {
  return {
    subject: texts.subject ?? '',
    heading: texts.heading ?? '',
    body: texts.body ?? '',
  };
}

/**
 * The edit dialog: a message's subject, heading and paragraph in each language, the
 * variables it may use, a live preview of the email for a sample order, and "Restore the
 * original text".
 *
 * @param props - The store, the message, and the actions.
 * @param props.storeId - The store.
 * @param props.setting - The message being edited.
 * @param props.pending - Whether it is being saved.
 * @param props.onClose - Closes the dialog.
 * @param props.onSave - Saves the texts in both languages.
 * @returns The dialog.
 */
function MessageTextsDialog({
  storeId,
  setting,
  pending,
  onClose,
  onSave,
}: {
  readonly storeId: string;
  readonly setting: StoreMessageSettingRecord;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSave: (texts: {
    readonly ar: MessageTextsForm;
    readonly en: MessageTextsForm;
  }) => void;
}): React.JSX.Element {
  const { t, locale: adminLocale } = useI18n<NotificationsCatalog>();
  const [locale, setLocale] = useState<'ar' | 'en'>(adminLocale === 'en' ? 'en' : 'ar');
  const [texts, setTexts] = useState({
    ar: readTextsForm(setting.ar),
    en: readTextsForm(setting.en),
  });
  const current = texts[locale];
  const settled = useDebouncedValue(JSON.stringify(current), PREVIEW_DELAY_MS);
  const preview = useQuery({
    queryKey: ['notifications', storeId, 'preview', setting.message, locale, settled],
    queryFn: () =>
      requestStoreMessagePreview(storeId, {
        message: setting.message,
        locale,
        texts: JSON.parse(settled) as MessageTextsForm,
      }),
    retry: false,
  });
  const name = t(`notifications.message.${setting.message}`);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        title={t('notifications.dialog.title', { message: name })}
        closeLabel={t('common.close')}
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              className="me-auto"
              onClick={() => {
                setTexts((all) => ({ ...all, [locale]: { subject: '', heading: '', body: '' } }));
              }}
            >
              {t('notifications.dialog.reset')}
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('notifications.dialog.cancel')}
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                onSave(texts);
              }}
            >
              {t('notifications.dialog.save')}
            </Button>
          </>
        }
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="flex flex-col gap-4">
            <SegmentedChoice
              label={t('notifications.dialog.language')}
              options={[
                { value: 'ar', label: 'العربية' },
                { value: 'en', label: 'English' },
              ]}
              value={locale}
              onChange={setLocale}
            />
            {TEXT_PARTS.map((part) => (
              <FormField key={part} label={t(`notifications.dialog.${part}`)}>
                {part === 'body' ? (
                  <Textarea
                    rows={5}
                    dir={locale === 'ar' ? 'rtl' : 'ltr'}
                    placeholder={t('notifications.dialog.placeholder')}
                    value={current[part]}
                    maxLength={2000}
                    onChange={(event) => {
                      const value = event.target.value;
                      setTexts((all) => ({ ...all, [locale]: { ...all[locale], [part]: value } }));
                    }}
                  />
                ) : (
                  <Input
                    dir={locale === 'ar' ? 'rtl' : 'ltr'}
                    placeholder={t('notifications.dialog.placeholder')}
                    value={current[part]}
                    maxLength={150}
                    onChange={(event) => {
                      const value = event.target.value;
                      setTexts((all) => ({ ...all, [locale]: { ...all[locale], [part]: value } }));
                    }}
                  />
                )}
              </FormField>
            ))}
            <p className="text-body-small text-muted-foreground">
              {t('notifications.dialog.variables', {
                variables: MESSAGE_VARIABLES[setting.message].map((name) => `{${name}}`).join(' '),
              })}
            </p>
            <p className="text-body-small text-muted-foreground">
              {t('notifications.dialog.whatsappNote')}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="text-label-default">{t('notifications.dialog.preview')}</h3>
            {preview.error ? (
              <p role="alert" className="text-body-small text-destructive">
                {t('notifications.dialog.previewFailed')}
              </p>
            ) : (
              <>
                <p className="text-body-small text-muted-foreground">
                  {t('notifications.dialog.previewSubject', {
                    subject: preview.data?.subject ?? '…',
                  })}
                </p>
                <iframe
                  title={t('notifications.dialog.preview')}
                  sandbox=""
                  srcDoc={preview.data?.html ?? ''}
                  className="h-[28rem] w-full rounded-md border border-border bg-white"
                />
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
