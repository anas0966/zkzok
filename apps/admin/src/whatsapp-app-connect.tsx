/**
 * The WhatsApp Business app's page (P5-10, part 2, ADR-0033; 25b's layout): connecting the
 * store's number through Meta's window, the number, the platform templates with Meta's review
 * and sending them again, the latest messages with what Meta reported, and disconnecting.
 * Meta's SDK never runs in the admin: its window is served by the API under its own policy and
 * answers on a same-origin channel with the state the admin made.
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
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useToast,
} from '@zkzok/ui';
import { useEffect, useRef, useState } from 'react';
import {
  buildAppConnectionsQueryKey,
  requestAppConnections,
  type AppListingRecord,
} from './apps-api.ts';
import { GraphqlRequestError } from './graphql-client.ts';
import type { AppsCatalog } from './messages.ts';
import { AppConnectHeader } from './payment-app-connect.tsx';
import {
  buildWhatsappAppQueryKey,
  buildWhatsappSignupUrl,
  requestWhatsappApp,
  submitWhatsappNumber,
  submitWhatsappTemplatesRetry,
  type WhatsappSendRecord,
  type WhatsappSignupResult,
  type WhatsappTemplateStatusValue,
  WHATSAPP_TEMPLATE_BADGES,
} from './whatsapp-api.ts';

/** The channel the connect window answers on (the API's `WHATSAPP_SIGNUP_CHANNEL`). */
const WHATSAPP_SIGNUP_CHANNEL = 'zkzok.whatsappSignup';

/** The connect window's size. */
const SIGNUP_WINDOW_FEATURES = 'popup,width=640,height=760';

/** The refusals of a connection that have their own message. */
const CONNECT_ERRORS = ['CREDENTIALS_INVALID', 'PROVIDER_UNREACHABLE'] as const;

/** Statuses Meta takes again when the templates are sent once more. */
const RETRIED_STATUSES = new Set<WhatsappTemplateStatusValue>(['rejected', 'failed']);

/** Each delivery state's badge. */
const DELIVERY_BADGES = {
  sent: 'secondary',
  delivered: 'success',
  read: 'success',
  failed: 'destructive',
} as const;

/** The time format of the messages and the connection. */
const TIME_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

/**
 * Reads a message's delivery for its badge: what Meta reported, or "sent" until it reports
 * (a send Meta refused is failed).
 *
 * @param send - The message.
 * @returns The state.
 */
function readDeliveryState(send: WhatsappSendRecord): keyof typeof DELIVERY_BADGES {
  if (send.status === 'failed') return 'failed';
  return send.deliveryStatus ?? 'sent';
}

/**
 * Makes the random state the connect window echoes, so only this page's window is believed.
 *
 * @returns 32 hex characters.
 */
function createSignupState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Reads the connect window's answer: the result to connect with, a cancellation or an error,
 * or nothing when it is not this window's (another state, another shape).
 *
 * @param posted - What the window posted.
 * @param state - This page's state.
 * @returns The answer, or `null`.
 */
export function readWhatsappSignupAnswer(
  posted: unknown,
  state: string,
): WhatsappSignupResult | 'CANCEL' | 'ERROR' | null {
  if (typeof posted !== 'object' || posted === null) return null;
  const answer = posted as Record<string, unknown>;
  if (answer['state'] !== state) return null;
  if (answer['event'] === 'CANCEL' || answer['event'] === 'ERROR') return answer['event'];
  const { code, wabaId, phoneNumberId } = answer;
  if (
    answer['event'] === 'FINISH' &&
    typeof code === 'string' &&
    typeof wabaId === 'string' &&
    typeof phoneNumberId === 'string'
  ) {
    return { code, wabaId, phoneNumberId };
  }
  return null;
}

/**
 * The WhatsApp Business app's page (25b for messaging).
 *
 * @param props - The store, the app and whether the member may change it.
 * @param props.storeId - The store.
 * @param props.listing - The app.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The page.
 */
export function WhatsappConnectScreen({
  storeId,
  listing,
  canEdit,
}: {
  readonly storeId: string;
  readonly listing: AppListingRecord;
  readonly canEdit: boolean;
}): React.JSX.Element | null {
  const { t, locale } = useI18n<AppsCatalog>();
  const app = listing.name;
  const connections = useQuery({
    queryKey: buildAppConnectionsQueryKey(storeId, 'messaging'),
    queryFn: () => requestAppConnections(storeId, 'messaging'),
  });
  const page = useQuery({
    queryKey: buildWhatsappAppQueryKey(storeId),
    queryFn: () => requestWhatsappApp(storeId),
  });
  if (!connections.data || !page.data) return null;
  const connection = connections.data.find((row) => row.appId === listing.id);
  return (
    <section className="grid gap-4">
      <AppConnectHeader
        storeId={storeId}
        listing={listing}
        connection={connection}
        canEdit={canEdit}
        tagline={t('apps.whatsapp.tagline')}
      />
      {connection?.status === 'error' && (
        <Alert variant="destructive" title={t('apps.connect.errorAlert.title', { app })}>
          {t('apps.whatsapp.error.failed')}
        </Alert>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="grid gap-4 lg:col-span-2">
          {connection ? (
            <Card>
              <CardHeader
                title={t('apps.whatsapp.number.title')}
                description={t('apps.whatsapp.number.description')}
              />
              <CardContent className="grid gap-1">
                <span dir="ltr" className="w-fit text-heading-h4">
                  {connection.publicKey}
                </span>
                <span className="text-body-small text-muted-foreground">
                  {t('apps.whatsapp.number.connectedAt', {
                    date: formatDate(locale, new Date(connection.connectedAt), TIME_FORMAT),
                  })}
                </span>
              </CardContent>
            </Card>
          ) : (
            <WhatsappConnectCard
              storeId={storeId}
              simulated={page.data.whatsappSignup?.simulated ?? null}
              canEdit={canEdit}
            />
          )}
          {connection && (
            <WhatsappTemplatesCard
              storeId={storeId}
              templates={page.data.whatsappTemplates}
              canEdit={canEdit}
            />
          )}
          <WhatsappSendsCard sends={page.data.whatsappSends} />
        </div>
        <Card>
          <CardHeader title={t('apps.whatsapp.usage.title')} />
          <CardContent className="grid gap-3 text-body-small text-muted-foreground">
            <p>{t('apps.whatsapp.usage.orders')}</p>
            <p>{t('apps.whatsapp.usage.reminders')}</p>
            <p>{t('apps.whatsapp.usage.codes')}</p>
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

/**
 * "Connect your number": opens the connect window and, when it answers with this page's state,
 * connects the number. Without the platform's Meta app it says so instead.
 *
 * @param props - The store, the signup's mode and the member's right.
 * @param props.storeId - The store.
 * @param props.simulated - Whether the simulator stands in for Meta, `null` when unavailable.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
function WhatsappConnectCard({
  storeId,
  simulated,
  canEdit,
}: {
  readonly storeId: string;
  readonly simulated: boolean | null;
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const [waiting, setWaiting] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const connect = useMutation({
    mutationFn: (result: WhatsappSignupResult) => submitWhatsappNumber(storeId, result),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: buildAppConnectionsQueryKey(storeId, 'messaging'),
        }),
        queryClient.invalidateQueries({ queryKey: buildWhatsappAppQueryKey(storeId) }),
      ]);
      showToast({ variant: 'success', title: t('apps.whatsapp.connect.done') });
    },
  });
  // The channel closes with the page, or once the window has answered.
  useEffect(
    () => () => {
      channel.current?.close();
    },
    [],
  );
  const stopWaiting = (): void => {
    channel.current?.close();
    channel.current = null;
    setWaiting(false);
  };
  const open = (): void => {
    stopWaiting();
    connect.reset();
    const state = createSignupState();
    const listener = new BroadcastChannel(WHATSAPP_SIGNUP_CHANNEL);
    listener.onmessage = (event: MessageEvent<unknown>) => {
      const answer = readWhatsappSignupAnswer(event.data, state);
      if (answer === null) return;
      stopWaiting();
      if (answer === 'CANCEL')
        showToast({ variant: 'info', title: t('apps.whatsapp.connect.cancelled') });
      else if (answer === 'ERROR')
        showToast({ variant: 'error', title: t('apps.whatsapp.error.failed') });
      else connect.mutate(answer);
    };
    channel.current = listener;
    setWaiting(true);
    window.open(
      buildWhatsappSignupUrl(state, locale),
      'zkzok-whatsapp-signup',
      SIGNUP_WINDOW_FEATURES,
    );
  };
  const refusal = connect.error instanceof GraphqlRequestError ? connect.error : null;
  const refusedCode = CONNECT_ERRORS.find((code) => code === refusal?.code);
  if (simulated === null) {
    return (
      <Alert variant="info" title={t('apps.whatsapp.connect.unavailable.title')}>
        {t('apps.whatsapp.connect.unavailable.description')}
      </Alert>
    );
  }
  return (
    <Card>
      <CardHeader
        title={t('apps.whatsapp.connect.title')}
        description={t('apps.whatsapp.connect.description')}
      />
      <CardContent className="grid gap-4">
        {connect.isError && (
          <Alert
            variant="destructive"
            title={t(
              refusedCode ? `apps.whatsapp.error.${refusedCode}` : 'apps.whatsapp.error.failed',
            )}
          />
        )}
        {simulated && (
          <p className="text-body-small text-muted-foreground">
            {t('apps.whatsapp.connect.simulated')}
          </p>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={waiting || connect.isPending} onClick={open}>
              {t('apps.whatsapp.connect.button')}
            </Button>
            {waiting && (
              <>
                <span role="status" className="text-body-small text-muted-foreground">
                  {t('apps.whatsapp.connect.waiting')}
                </span>
                <Button variant="ghost" onClick={stopWaiting}>
                  {t('apps.whatsapp.connect.cancel')}
                </Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The platform templates in the store's account, each with Meta's review, and sending the
 * rejected or failed ones again.
 *
 * @param props - The store, its templates and the member's right.
 * @param props.storeId - The store.
 * @param props.templates - The templates.
 * @param props.canEdit - Whether the member has settings: edit.
 * @returns The card.
 */
function WhatsappTemplatesCard({
  storeId,
  templates,
  canEdit,
}: {
  readonly storeId: string;
  readonly templates: Awaited<ReturnType<typeof requestWhatsappApp>>['whatsappTemplates'];
  readonly canEdit: boolean;
}): React.JSX.Element {
  const { t } = useI18n<AppsCatalog>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const retry = useMutation({
    mutationFn: () => submitWhatsappTemplatesRetry(storeId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: buildWhatsappAppQueryKey(storeId) });
      showToast({ variant: 'success', title: t('apps.whatsapp.templates.retried') });
    },
    onError: () => {
      showToast({ variant: 'error', title: t('apps.whatsapp.error.PROVIDER_UNREACHABLE') });
    },
  });
  const retriable = templates.some((template) => RETRIED_STATUSES.has(template.status));
  return (
    <Card>
      <CardHeader
        title={t('apps.whatsapp.templates.title')}
        description={t('apps.whatsapp.templates.description')}
      />
      <CardContent className="grid gap-4">
        {templates.length === 0 ? (
          <p className="text-body-small text-muted-foreground">
            {t('apps.whatsapp.templates.empty')}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('apps.whatsapp.templates.column.message')}</TableHead>
                <TableHead>{t('apps.whatsapp.templates.column.language')}</TableHead>
                <TableHead>{t('apps.whatsapp.templates.column.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((template) => (
                <TableRow key={`${template.name}-${template.language}`}>
                  <TableCell>{t(`apps.whatsapp.message.${template.message}`)}</TableCell>
                  <TableCell>
                    {t(`apps.whatsapp.templates.language.${template.language}`)}
                  </TableCell>
                  <TableCell>
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge variant={WHATSAPP_TEMPLATE_BADGES[template.status]}>
                        {t(`apps.whatsapp.status.${template.status}`)}
                      </Badge>
                      {template.reason && (
                        <span dir="ltr" className="text-body-small text-muted-foreground">
                          {template.reason}
                        </span>
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {canEdit && retriable && (
          <Button
            variant="outline"
            className="w-fit"
            disabled={retry.isPending}
            onClick={() => {
              retry.mutate();
            }}
          >
            {t('apps.whatsapp.templates.retry')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The latest WhatsApp messages: which, to whom (masked), when, and what Meta reported.
 *
 * @param props - The messages.
 * @param props.sends - The latest messages, newest first.
 * @returns The card.
 */
function WhatsappSendsCard({
  sends,
}: {
  readonly sends: readonly WhatsappSendRecord[];
}): React.JSX.Element {
  const { t, locale } = useI18n<AppsCatalog>();
  return (
    <Card>
      <CardHeader
        title={t('apps.whatsapp.sends.title')}
        description={t('apps.whatsapp.sends.description')}
      />
      <CardContent>
        {sends.length === 0 ? (
          <EmptyState icon="msg" title={t('apps.whatsapp.sends.empty')} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('apps.whatsapp.sends.column.message')}</TableHead>
                <TableHead>{t('apps.whatsapp.sends.column.to')}</TableHead>
                <TableHead>{t('apps.whatsapp.sends.column.sent')}</TableHead>
                <TableHead>{t('apps.whatsapp.sends.column.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sends.map((send) => {
                const delivery = readDeliveryState(send);
                return (
                  <TableRow key={send.id}>
                    <TableCell>{t(`apps.whatsapp.message.${send.purpose}`)}</TableCell>
                    <TableCell>
                      <span dir="ltr">{send.recipientMask}</span>
                    </TableCell>
                    <TableCell>{formatDate(locale, new Date(send.sentAt), TIME_FORMAT)}</TableCell>
                    <TableCell>
                      <Badge variant={DELIVERY_BADGES[delivery]}>
                        {t(`apps.whatsapp.delivery.${delivery}`)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
