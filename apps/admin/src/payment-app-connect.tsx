/**
 * Connecting an app with the merchant's own keys (Figma 25b and its states 25c; P5-06,
 * ADR-0031; shipping apps too, P5-08, ADR-0032): the keys of a mode, checked with the provider before anything is saved; the
 * store's webhook address and its last event; what the checkout gets; and disconnecting. The
 * secret never comes back: only its last 4 characters.
 * @module admin
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDate } from '@zkzok/i18n';
import { useI18n } from '@zkzok/i18n/react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  FormField,
  Input,
  useToast,
} from '@zkzok/ui';
import { useState } from 'react';
import {
  buildAppConnectionsQueryKey,
  requestAppSetup,
  requestAppConnections,
  submitAppConnection,
  submitAppDisconnect,
  submitAppConnectionCheck,
  type AppListingRecord,
  type AppConnectionRecord,
  type AppModeValue,
  type AppSetupRecord,
} from './apps-api.ts';
import { AppIcon } from './app-parts.tsx';
import { GraphqlRequestError } from './graphql-client.ts';
import type { AppsCatalog } from './messages.ts';
import { ConfirmDialog } from './product-editor/editor-chrome.tsx';
import { SegmentedChoice } from './segmented-choice.tsx';

/** Where each provider shows the merchant their keys ("Where do I find my keys?"). */
const KEY_PAGES: Readonly<Record<string, string>> = {
  stripe: 'https://dashboard.stripe.com/apikeys',
  paypal: 'https://developer.paypal.com/dashboard/applications',
  tap: 'https://businesses.tap.company',
};

/** Apps that register an endpoint at the provider (Tap sends to an address per payment). */
const REGISTERED_WEBHOOK_APPS = new Set(['stripe', 'paypal']);

/** The key fields the admin has texts for. */
type CredentialFieldName =
  'publishableKey' | 'secretKey' | 'clientId' | 'clientSecret' | 'accountNumber' | 'apiKey';

/** The refusals of a connection that have their own message. */
const CONNECT_ERRORS = ['CREDENTIALS_INVALID', 'MODE_MISMATCH', 'PROVIDER_UNREACHABLE'] as const;

/** Each connection state's badge. */
const CONNECTION_BADGES = {
  connected: 'success',
  error: 'destructive',
  notConnected: 'outline',
} as const;

/** What disconnecting each kind of app does, in its confirmation. */
const DISCONNECT_DESCRIPTIONS = {
  payments: 'apps.connect.disconnectDialog.description',
  shipping: 'apps.connect.shipping.disconnect',
  messaging: 'apps.whatsapp.disconnect',
} as const;

/** The time format of the last event and the last check. */
const CHECKED_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

/**
 * Tells whether a key field has its own texts in the admin's messages.
 *
 * @param name - The field's name, from the API.
 * @returns True for a known field.
 */
function isKnownCredentialField(name: string): name is CredentialFieldName {
  return [
    'publishableKey',
    'secretKey',
    'clientId',
    'clientSecret',
    'accountNumber',
    'apiKey',
  ].includes(name);
}

/**
 * Reads the connection's state for its badge and the 40 card: connected, refused at its last
 * check, or not connected yet.
 *
 * @param connection - The connection, if any.
 * @returns The state.
 */
export function readPaymentConnectionState(
  connection: AppConnectionRecord | undefined,
): 'connected' | 'error' | 'notConnected' {
  if (!connection) return 'notConnected';
  return connection.status === 'error' ? 'error' : 'connected';
}

/**
 * The connect screen of an installed payment or shipping app (25b).
 *
 * @param props - The store, the app and whether the member may change it.
 * @param props.storeId - The store.
 * @param props.currency - The store's currency.
 * @param props.listing - The app.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The screen.
 */
export function AppConnectScreen({
  storeId,
  currency,
  listing,
  canEdit,
}: {
  readonly storeId: string;
  readonly currency: string;
  readonly listing: AppListingRecord;
  readonly canEdit: boolean;
}): React.JSX.Element | null {
  const { t } = useI18n<AppsCatalog>();
  const app = listing.name;
  const setup = useQuery({
    queryKey: ['paymentAppSetup', storeId, listing.id],
    queryFn: () => requestAppSetup(storeId, listing.id),
  });
  const connections = useQuery({
    queryKey: buildAppConnectionsQueryKey(storeId, listing.category),
    queryFn: () => requestAppConnections(storeId, listing.category),
  });
  if (!setup.data || !connections.data) return null;
  const connection = connections.data.find((row) => row.appId === listing.id);
  const supported = setup.data.currencies.includes(currency);
  const shipping = listing.category === 'shipping';
  return (
    <section className="grid gap-4">
      <AppConnectHeader
        storeId={storeId}
        listing={listing}
        connection={connection}
        canEdit={canEdit}
        tagline={t(shipping ? 'apps.connect.shipping.tagline' : 'apps.connect.tagline', { app })}
      >
        {connection && (
          <Badge variant={connection.mode === 'test' ? 'warning' : 'secondary'}>
            {t(`apps.connect.mode.${connection.mode}`)}
          </Badge>
        )}
      </AppConnectHeader>
      {connection?.status === 'error' && (
        <Alert variant="destructive" title={t('apps.connect.errorAlert.title', { app })}>
          {t(shipping ? 'apps.connect.shipping.errorAlert' : 'apps.connect.errorAlert.description')}
        </Alert>
      )}
      {connection?.status === 'connected' && connection.mode === 'test' && (
        <Alert variant="warning" title={t('apps.connect.testAlert.title')}>
          {t(shipping ? 'apps.connect.shipping.testAlert' : 'apps.connect.testAlert.description')}
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          <PaymentKeysCard
            storeId={storeId}
            listing={listing}
            setup={setup.data}
            connection={connection}
            canEdit={canEdit}
          />
          {connection && (
            <PaymentWebhookCard
              storeId={storeId}
              listing={listing}
              connection={connection}
              canEdit={canEdit}
            />
          )}
        </div>
        <div className="grid gap-4">
          {shipping ? (
            <Card>
              <CardHeader title={t('apps.connect.shipping.usage.title')} />
              <CardContent className="grid gap-3 text-body-small text-muted-foreground">
                <p>{t('apps.connect.shipping.usage.rates', { app })}</p>
                <p>{t('apps.connect.shipping.usage.labels', { app })}</p>
                <p>{t('apps.connect.shipping.usage.tracking', { app })}</p>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardHeader title={t('apps.connect.checkout.title')} />
              <CardContent className="grid gap-3 text-body-small">
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">
                    {t('apps.connect.checkout.currency', { currency })}
                  </span>
                  <Badge variant={supported ? 'success' : 'destructive'}>
                    {t(
                      supported
                        ? 'apps.connect.checkout.supported'
                        : 'apps.connect.checkout.unsupported',
                    )}
                  </Badge>
                </p>
                {!supported && (
                  <p className="text-muted-foreground">
                    {t('apps.connect.checkout.unsupportedNote', { app, currency })}
                  </p>
                )}
                <p className="flex flex-wrap justify-between gap-2">
                  <span className="text-muted-foreground">{t('apps.connect.checkout.page')}</span>
                  <span>{t('apps.connect.checkout.pageValue', { app })}</span>
                </p>
                <p className="text-muted-foreground">{t('apps.connect.checkout.cards', { app })}</p>
              </CardContent>
            </Card>
          )}
          <PaymentKeysPrivacyCard app={app} connection={connection} />
        </div>
      </div>
    </section>
  );
}

/**
 * A connected app's header (25b): its icon, name and connection state, what it does, and
 * "Disconnect" for a member who may change it. The WhatsApp app's page uses it too.
 *
 * @param props - The store, the app, its connection, the member's right and the tagline.
 * @param props.storeId - The store.
 * @param props.listing - The app.
 * @param props.connection - Its connection, if any.
 * @param props.canEdit - Whether the member has settings: edit.
 * @param props.tagline - What the app does for the store.
 * @param props.children - More badges by the state (the mode), if any.
 * @returns The header.
 */
export function AppConnectHeader({
  storeId,
  listing,
  connection,
  canEdit,
  tagline,
  children,
}: {
  readonly storeId: string;
  readonly listing: AppListingRecord;
  readonly connection: AppConnectionRecord | undefined;
  readonly canEdit: boolean;
  readonly tagline: string;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  const state = readPaymentConnectionState(connection);
  return (
    <header className="flex flex-wrap items-center gap-4">
      <AppIcon name={listing.name} />
      <div className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <h1 className="text-heading-h3">{listing.name}</h1>
          <Badge variant={CONNECTION_BADGES[state]}>{t(`apps.connect.state.${state}`)}</Badge>
          {children}
        </span>
        <p className="text-body-small text-muted-foreground">{tagline}</p>
      </div>
      {connection && canEdit && <DisconnectButton storeId={storeId} listing={listing} />}
    </header>
  );
}

/**
 * "Your keys stay private", with the time of the last check.
 *
 * @param props - The app's name and its connection.
 * @param props.app - The app's name.
 * @param props.connection - The connection, if any.
 * @returns The card.
 */
function PaymentKeysPrivacyCard({
  app,
  connection,
}: {
  readonly app: string;
  readonly connection: AppConnectionRecord | undefined;
}): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  return (
    <Card>
      <CardHeader title={t('apps.connect.private.title')} />
      <CardContent className="grid gap-3 text-body-small text-muted-foreground">
        <p>{t('apps.connect.private.description')}</p>
        {connection && (
          <p>
            {t('apps.connect.private.checked', {
              app,
              time: formatDate(locale, new Date(connection.checkedAt), CHECKED_FORMAT),
            })}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The keys card: the mode, each key field (the secret shown only by its last 4 characters),
 * and saving them, which checks them with the provider first.
 *
 * @param props - The store, the app, its fields and its connection.
 * @param props.storeId - The store.
 * @param props.listing - The app.
 * @param props.setup - Its key fields.
 * @param props.connection - Its connection, if any.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
function PaymentKeysCard({
  storeId,
  listing,
  setup,
  connection,
  canEdit,
}: {
  readonly storeId: string;
  readonly listing: AppListingRecord;
  readonly setup: AppSetupRecord;
  readonly connection: AppConnectionRecord | undefined;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  const app = listing.name;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [mode, setMode] = useState<AppModeValue>(connection?.mode ?? 'test');
  const [values, setValues] = useState<Record<string, string>>(() =>
    connection?.publicKey
      ? Object.fromEntries(
          setup.fields
            .filter((field) => !field.secret)
            .map((field) => [field.name, connection.publicKey ?? '']),
        )
      : {},
  );
  // A saved secret may stay empty in the same mode: the API keeps it.
  const keepsSecret = connection?.mode === mode;
  const save = useMutation({
    mutationFn: () =>
      submitAppConnection(
        storeId,
        listing.id,
        mode,
        Object.fromEntries(
          setup.fields.map((field) => [field.name, (values[field.name] ?? '').trim()]),
        ),
      ),
    onSuccess: async () => {
      setValues((current) =>
        Object.fromEntries(
          setup.fields
            .filter((field) => !field.secret)
            .map((field) => [field.name, current[field.name] ?? '']),
        ),
      );
      await queryClient.invalidateQueries({
        queryKey: buildAppConnectionsQueryKey(storeId, listing.category),
      });
      showToast({ variant: 'success', title: t('apps.connect.keys.done', { app }) });
    },
  });
  const refusal = save.error instanceof GraphqlRequestError ? save.error : null;
  const refusedCode = CONNECT_ERRORS.find((code) => code === refusal?.code);
  const missingField = refusal?.code === 'VALIDATION' ? refusal.field : undefined;
  return (
    <Card>
      <CardHeader
        title={t('apps.connect.keys.title')}
        description={t('apps.connect.keys.description', { app })}
      />
      <CardContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          {canEdit && (
            <div className="w-fit">
              <SegmentedChoice
                label={t('apps.connect.keys.title')}
                options={(['test', 'live'] as const).map((value) => ({
                  value,
                  label: t(`apps.connect.mode.${value}`),
                }))}
                value={mode}
                onChange={(value) => {
                  setMode(value);
                  save.reset();
                }}
              />
            </div>
          )}
          {refusedCode && (
            <Alert variant="destructive" title={t(`apps.connect.error.${refusedCode}`, { app })} />
          )}
          {setup.fields.map((field) => {
            const known = isKnownCredentialField(field.name) ? field.name : null;
            const savedHint = field.secret && keepsSecret ? connection.secretHint : null;
            let helper = known ? t(`apps.connect.field.${known}.helper`) : undefined;
            if (savedHint) helper = t('apps.connect.keys.saved', { hint: savedHint });
            let error: string | undefined;
            if (missingField === field.name) error = t('apps.connect.error.required');
            else if (refusedCode === 'MODE_MISMATCH' && field.secret) {
              error = t('apps.connect.error.modeField', { mode: t(`apps.connect.mode.${mode}`) });
            }
            return (
              <FormField
                key={field.name}
                label={known ? t(`apps.connect.field.${known}`) : field.name}
                {...(helper === undefined ? {} : { helper })}
                {...(error === undefined ? {} : { error })}
              >
                <Input
                  name={field.name}
                  type={field.secret ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={false}
                  dir="ltr"
                  disabled={!canEdit}
                  value={values[field.name] ?? ''}
                  placeholder={savedHint ? `••••••••••••${savedHint}` : undefined}
                  onChange={(event) => {
                    const { value } = event.target;
                    setValues((current) => ({ ...current, [field.name]: value }));
                  }}
                />
              </FormField>
            );
          })}
          <div className="flex flex-wrap items-center gap-4">
            {canEdit && (
              <Button type="submit" disabled={save.isPending}>
                {save.isPending
                  ? t('apps.connect.keys.saving', { app })
                  : t('apps.connect.keys.save')}
              </Button>
            )}
            {KEY_PAGES[listing.id] && (
              <a
                href={KEY_PAGES[listing.id]}
                target="_blank"
                rel="noreferrer noopener"
                className="text-label-default underline-offset-4 hover:underline"
              >
                {t('apps.connect.keys.where')}
              </a>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/**
 * The webhook card: the store's address at the platform, its last event, and checking the
 * connection again.
 *
 * @param props - The store, the app and its connection.
 * @param props.storeId - The store.
 * @param props.listing - The app.
 * @param props.connection - Its connection.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
function PaymentWebhookCard({
  storeId,
  listing,
  connection,
  canEdit,
}: {
  readonly storeId: string;
  readonly listing: AppListingRecord;
  readonly connection: AppConnectionRecord;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const app = listing.name;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const check = useMutation({
    mutationFn: () => submitAppConnectionCheck(storeId, listing.id),
    onSuccess: async (checked) => {
      await queryClient.invalidateQueries({
        queryKey: buildAppConnectionsQueryKey(storeId, listing.category),
      });
      showToast(
        checked.status === 'connected'
          ? { variant: 'success', title: t('apps.connect.webhook.checked', { app }) }
          : { variant: 'error', title: t('apps.connect.webhook.refused', { app }) },
      );
    },
    onError: () => {
      showToast({ variant: 'error', title: t('apps.connect.error.PROVIDER_UNREACHABLE', { app }) });
    },
  });
  const last = connection.lastEvent;
  return (
    <Card>
      <CardHeader
        title={t(
          listing.category === 'shipping'
            ? 'apps.connect.shipping.webhook.title'
            : 'apps.connect.webhook.title',
        )}
        description={t(
          listing.category === 'shipping'
            ? 'apps.connect.shipping.webhook.description'
            : REGISTERED_WEBHOOK_APPS.has(listing.id)
              ? 'apps.connect.webhook.registered'
              : 'apps.connect.webhook.perPayment',
          { app },
        )}
      >
        <Badge variant={last ? 'success' : 'outline'} className="w-fit">
          {t(last ? 'apps.connect.webhook.receiving' : 'apps.connect.webhook.waiting')}
        </Badge>
      </CardHeader>
      <CardContent className="grid gap-3 text-body-small">
        <code dir="ltr" className="block rounded-lg bg-muted p-3 font-mono break-all">
          {connection.webhookUrl}
        </code>
        <p className="flex flex-wrap justify-between gap-2">
          <span className="text-muted-foreground">{t('apps.connect.webhook.lastEvent')}</span>
          <span dir={last ? 'ltr' : undefined}>
            {last
              ? `${last.type} · ${formatDate(locale, new Date(last.receivedAt), CHECKED_FORMAT)}`
              : t('apps.connect.webhook.none')}
          </span>
        </p>
        {canEdit && (
          <Button
            variant="outline"
            className="w-fit"
            disabled={check.isPending}
            onClick={() => {
              check.mutate();
            }}
          >
            {t('apps.connect.webhook.check')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Disconnects the app after a confirmation: its keys (or its token) are deleted.
 *
 * @param props - The store and the app.
 * @param props.storeId - The store.
 * @param props.listing - The app.
 * @returns The button and its dialog.
 */
function DisconnectButton({
  storeId,
  listing,
}: {
  readonly storeId: string;
  readonly listing: AppListingRecord;
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  const app = listing.name;
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const disconnect = useMutation({
    mutationFn: () => submitAppDisconnect(storeId, listing.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: buildAppConnectionsQueryKey(storeId, listing.category),
      });
      setOpen(false);
      showToast({ variant: 'success', title: t('apps.connect.disconnected', { app }) });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('apps.error.save') });
    },
  });
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('apps.connect.disconnect')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('apps.connect.disconnectDialog.title', { app })}
        description={t(DISCONNECT_DESCRIPTIONS[listing.category], { app })}
        confirmLabel={t('apps.connect.disconnectDialog.confirm')}
        pending={disconnect.isPending}
        onConfirm={() => {
          disconnect.mutate();
        }}
      />
    </>
  );
}
